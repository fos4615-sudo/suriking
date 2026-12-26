'use strict';
// ATCP 가상 거래 매시간 시험. 여러 경우를 무작위로 골라 돌리고, 결과를 atcp-tests/log.json에 쌓는다.
// 실제 돈, 실제 PG, 개인정보 없음. 사용법: node atcp-sim/hourly.js [기록 폴더]
const fs = require('node:fs');
const path = require('node:path');
const { Hub, DAY } = require('./src/hub');
const { MockPG } = require('./src/mock-pg');
const { MockCarrier } = require('./src/mock-carrier');
const { Agent } = require('./src/agent');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'atcp-tests'));
const KEEP = 2000, PER_RUN = 8;
const STATE = path.resolve(process.argv[3] || path.join(__dirname, '..', 'fosej-mall', 'public', 'static-state.json'));

// 쇼핑몰에 등록된 상품 가운데 가격이 있는 것. 매일 새로 들어온 상품(autoImport)을 먼저 쓴다.
function loadProducts() {
  try {
    const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    const all = (st.products || []).filter(p => p && p.status === 'approved' && !p.soldOut && Number(p.sellingPrice) >= 1000 && Number(p.sellingPrice) <= 500000)
      .map(p => ({ id: p.id, name: String(p.name || '').slice(0, 60), price: Math.round(Number(p.sellingPrice)), fresh: !!p.autoImport }));
    const fresh = all.filter(p => p.fresh);
    return { fresh, all };
  } catch { return { fresh: [], all: [] }; }
}

function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const kst = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

function world(r, opts = {}, product = null) {
  const T0 = 1798070400;
  const pg = new MockPG(); const carrier = new MockCarrier();
  const hub = new Hub({ pg, carrier });
  const sAI = new Agent(), bAI = new Agent();
  const seller = hub.registerSeller({ name: '시험 판매처', bizNo: '123-45-67890', ecommerceNo: '2026-시험-0001', publicKey: sAI.publicKey, now: T0 });
  hub.approveSeller(seller.id, { by: 'admin', now: T0 });
  sAI.id = hub.addAgent({ ownerId: seller.id, role: 'seller', publicKey: sAI.publicKey, now: T0 }).id;
  const buyer = hub.registerBuyer({ name: '시험 구매자', identityVerified: true, now: T0 });
  bAI.id = hub.addAgent({ ownerId: buyer.id, role: 'buyer', publicKey: bAI.publicKey, now: T0 }).id;
  // 상품이 있으면 그 가격이 한도 안에 들도록 위임장을 만든다
  const maxPerOrder = product ? 10000 * (Math.ceil(product.price / 10000) + 1 + Math.floor(r() * 3)) : 10000 * (2 + Math.floor(r() * 8));
  const mandate = hub.createMandate({ buyerId: buyer.id, agentId: bAI.id, maxPerOrder, monthlyLimit: maxPerOrder * 2, allowedSellers: [seller.id],
    categories: ['생활용품'], expiresAt: T0 + 30 * DAY, autoConfirm: { enabled: true, coolOffSec: opts.coolOff || 0 }, now: T0 });
  const amount = product ? product.price : 1000 * (1 + Math.floor(r() * (maxPerOrder / 1000 - 1)));
  const item = product ? product.name : '시험 상품';
  const w = { T0, hub, pg, carrier, sAI, bAI, seller, buyer, mandate, amount, product, t: T0 + 100 };
  w.order = (amt = amount, t = w.t) => hub.handle(bAI.msg('ORDER', { sellerId: seller.id, mandateId: mandate.id, item, productId: product ? product.id : undefined, category: '생활용품', amount: amt }, t), t);
  w.s = (type, f, t) => hub.handle(sAI.msg(type, f, t), t);
  w.b = (type, f, t) => hub.handle(bAI.msg(type, f, t), t);
  return w;
}
function expectError(fn, code) {
  try { fn(); } catch (e) { if (e.code === code) return; throw new Error(`${code} 대신 ${e.code || e.message}`); }
  throw new Error(`${code} 거절이 일어나지 않음`);
}
function ship(w, o, t) { w.s('ACCEPTED', { orderId: o.id }, t); w.s('SHIPPED', { orderId: o.id, carrier: 'CJ', tracking: 'T-' + o.id }, t + 600); }

// 모든 경우가 끝난 뒤 늘 지켜져야 하는 것
function invariants(w) {
  const v = w.hub.ledger.verify(); if (!v.ok) throw new Error('장부 해시 사슬이 깨짐 (순번 ' + v.seq + ')');
  let spent = 0;
  for (const o of w.hub.orders.values()) {
    const p = w.pg.get(o.pgId);
    if (o.state === 'SETTLED' && p.status !== 'SETTLED') throw new Error('ATCP는 정산, PG는 ' + p.status);
    if (p.status === 'SETTLED' && (!o.times.verified || w.carrier.lookup(o.carrier, o.tracking) !== 'DELIVERED')) throw new Error('택배 기록 확인 없이 정산됨');
    if (o.state === 'REFUNDED' && p.status !== 'CANCELLED') throw new Error('ATCP는 환불, PG는 ' + p.status);
    if (o.state !== 'REFUNDED') spent += o.amount;
    if (o.offerId) { const f = w.hub.offers.get(o.offerId); if (!f || f.price !== o.amount || f.item !== o.item) throw new Error('제안과 주문이 다름'); }
  }
  if (spent !== w.mandate.spent) throw new Error(`위임장 사용액 불일치 (${w.mandate.spent} ≠ ${spent})`);
}

const CASES = {
  normal: ['정상 거래', (w, r) => {
    const o = w.order(); ship(w, o, w.t); w.carrier.set('CJ', 'T-' + o.id, 'DELIVERED');
    const td = w.t + Math.floor((0.5 + r() * 3) * DAY); w.s('DELIVERED', { orderId: o.id }, td);
    w.b('CONFIRM', { orderId: o.id }, td + 3); w.hub.tick(td + 3 * DAY);
    if (o.state !== 'SETTLED') throw new Error('정산되지 않음: ' + o.state);
  }],
  fake: ['판매자 가짜 판매완료', (w) => {
    const o = w.order(); ship(w, o, w.t); w.s('DELIVERED', { orderId: o.id }, w.t + DAY);
    if (o.state !== 'HOLD') throw new Error('보류되지 않음: ' + o.state);
    w.hub.tick(w.t + 9 * DAY); if (o.state !== 'REFUND_NEEDED') throw new Error('환불 필요로 넘어가지 않음: ' + o.state);
    w.hub.approveRefund(o.id, { by: 'admin', now: w.t + 9 * DAY + 60 }); if (o.state !== 'REFUNDED') throw new Error('환불되지 않음');
  }],
  lateCarrier: ['택배 기록 늦게 확인', (w, r) => {
    const o = w.order(); ship(w, o, w.t); w.s('DELIVERED', { orderId: o.id }, w.t + DAY);
    w.carrier.set('CJ', 'T-' + o.id, 'DELIVERED'); const tt = w.t + Math.floor((1.5 + r() * 4) * DAY); w.hub.tick(tt);
    if (o.state !== 'DELIVERED_VERIFIED') throw new Error('다시 진행되지 않음: ' + o.state);
    w.b('CONFIRM', { orderId: o.id }, tt + 5); w.hub.tick(tt + 3 * DAY); if (o.state !== 'SETTLED') throw new Error('정산되지 않음');
  }],
  disputeRefund: ['분쟁 후 환불 결정', (w) => {
    const o = w.order(); ship(w, o, w.t); w.carrier.set('CJ', 'T-' + o.id, 'DELIVERED'); w.s('DELIVERED', { orderId: o.id }, w.t + DAY);
    w.b('DISPUTE', { orderId: o.id, reason: '파손' }, w.t + DAY + 10); w.hub.tick(w.t + 10 * DAY);
    if (w.pg.get(o.pgId).status === 'SETTLED') throw new Error('분쟁 중 PG가 정산함');
    w.hub.resolveDispute(o.id, { by: 'admin', decision: 'refund', now: w.t + 10 * DAY }); if (o.state !== 'REFUNDED') throw new Error('환불되지 않음');
  }],
  disputeConfirm: ['분쟁 후 지급 결정', (w) => {
    const o = w.order(); ship(w, o, w.t); w.carrier.set('CJ', 'T-' + o.id, 'DELIVERED'); w.s('DELIVERED', { orderId: o.id }, w.t + DAY);
    w.b('DISPUTE', { orderId: o.id, reason: '설명과 다름' }, w.t + DAY + 10);
    w.hub.resolveDispute(o.id, { by: 'admin', decision: 'confirm', now: w.t + 2 * DAY }); w.hub.tick(w.t + 5 * DAY);
    if (o.state !== 'SETTLED') throw new Error('정산되지 않음: ' + o.state);
  }],
  overLimit: ['1회 한도 초과 주문', (w) => { expectError(() => w.order(w.mandate.maxPerOrder + 1000), 'OVER_LIMIT'); }],
  monthly: ['월 한도 초과 주문', (w) => { w.order(w.mandate.maxPerOrder); w.order(w.mandate.maxPerOrder, w.t + 1); expectError(() => w.order(1000, w.t + 2), 'OVER_LIMIT'); }],
  replay: ['같은 메시지 재전송', (w) => {
    const env = w.bAI.msg('ORDER', { sellerId: w.seller.id, mandateId: w.mandate.id, item: 'x', category: '생활용품', amount: 1000 }, w.t);
    w.hub.handle(env, w.t); expectError(() => w.hub.handle(env, w.t + 1), 'REPLAY');
  }],
  forged: ['금액을 바꾼 위조 메시지', (w) => {
    const env = w.bAI.msg('ORDER', { sellerId: w.seller.id, mandateId: w.mandate.id, item: 'x', category: '생활용품', amount: 1000 }, w.t);
    expectError(() => w.hub.handle({ body: { ...env.body, amount: 9000 }, sig: env.sig }, w.t), 'BAD_SIGNATURE');
  }],
  impersonate: ['남의 AI 사칭', (w) => {
    const fake = new Agent(); fake.id = w.bAI.id;
    expectError(() => w.hub.handle(fake.msg('ORDER', { sellerId: w.seller.id, mandateId: w.mandate.id, item: 'x', category: '생활용품', amount: 1000 }, w.t), w.t), 'BAD_SIGNATURE');
  }],
  sellerCancel: ['판매자 취소', (w) => { const o = w.order(); w.s('CANCEL', { orderId: o.id }, w.t + 30); if (o.state !== 'REFUNDED' || w.mandate.spent !== 0) throw new Error('즉시 환불되지 않음'); }],
  noShip: ['판매자가 발송하지 않음', (w) => {
    const o = w.order(); w.s('ACCEPTED', { orderId: o.id }, w.t + 5); w.hub.tick(w.t + 3 * DAY + 60);
    if (o.state !== 'REFUND_NEEDED') throw new Error('환불 필요로 넘어가지 않음: ' + o.state);
    w.hub.approveRefund(o.id, { by: 'admin', now: w.t + 3 * DAY + 120 });
  }],
  suspended: ['정지된 판매처와 거래', (w) => { w.hub.suspendSeller(w.seller.id, { by: 'admin', reason: '시험', now: w.t }); expectError(() => w.order(), 'SELLER_NOT_ACTIVE'); }],
  expired: ['기한 지난 위임장', (w) => { expectError(() => w.order(1000, w.T0 + 31 * DAY), 'MANDATE_EXPIRED'); }],
  coolOff: ['확인 대기 시간 전 확정 시도', (w) => {
    const o = w.order(); ship(w, o, w.t); w.carrier.set('CJ', 'T-' + o.id, 'DELIVERED'); w.s('DELIVERED', { orderId: o.id }, w.t + DAY);
    expectError(() => w.b('CONFIRM', { orderId: o.id }, w.t + DAY + 60), 'TOO_EARLY');
    w.b('CONFIRM', { orderId: o.id }, w.t + DAY + 3700); if (o.state !== 'CONFIRMED') throw new Error('대기 뒤 확정되지 않음');
  }, { coolOff: 3600 }],
  autoConfirm: ['구매자 AI 무응답, PG 자동확정', (w) => {
    const o = w.order(); ship(w, o, w.t); w.carrier.set('CJ', 'T-' + o.id, 'DELIVERED'); w.s('DELIVERED', { orderId: o.id }, w.t + DAY);
    w.hub.tick(w.t + 4 * DAY + 10); w.hub.tick(w.t + 6 * DAY + 20); if (o.state !== 'SETTLED') throw new Error('정산되지 않음: ' + o.state);
  }],
  roleViolation: ['판매자 AI가 구매확정 시도', (w) => { const o = w.order(); expectError(() => w.s('CONFIRM', { orderId: o.id }, w.t + 1), 'BAD_TYPE'); }],
  otherSeller: ['다른 판매자 AI가 남의 주문 처리', (w) => {
    const o = w.order(); const other = new Agent();
    const s2 = w.hub.registerSeller({ name: '다른 판매처', bizNo: '222-22-22222', ecommerceNo: '2026-시험-0002', publicKey: other.publicKey, now: w.t });
    w.hub.approveSeller(s2.id, { by: 'admin', now: w.t });
    other.id = w.hub.addAgent({ ownerId: s2.id, role: 'seller', publicKey: other.publicKey, now: w.t }).id;
    expectError(() => w.hub.handle(other.msg('ACCEPTED', { orderId: o.id }, w.t + 1), w.t + 1), 'FORBIDDEN');
  }],
  offerFlow: ['조건 요청 → 판매자 제안 → 주문', (w) => {
    const { off } = offerSetup(w);
    const o = w.hub.handle(w.bAI.msg('ORDER', { sellerId: w.seller.id, mandateId: w.mandate.id, offerId: off.id, item: off.item, category: '생활용품', amount: off.price }, w.t + 120), w.t + 120);
    ship(w, o, w.t + 130); w.carrier.set('CJ', 'T-' + o.id, 'DELIVERED');
    const td = w.t + DAY; w.s('DELIVERED', { orderId: o.id }, td); w.b('CONFIRM', { orderId: o.id }, td + 3); w.hub.tick(td + 3 * DAY);
    if (o.state !== 'SETTLED' || o.offerId !== off.id) throw new Error('제안대로 정산되지 않음 (' + o.state + ')');
    expectError(() => w.hub.handle(w.bAI.msg('ORDER', { sellerId: w.seller.id, mandateId: w.mandate.id, offerId: off.id, item: off.item, category: '생활용품', amount: off.price }, td + 4 * DAY), td + 4 * DAY), 'BAD_OFFER');
  }],
  offerMismatch: ['제안과 다른 금액으로 주문', (w) => {
    const { off } = offerSetup(w);
    expectError(() => w.hub.handle(w.bAI.msg('ORDER', { sellerId: w.seller.id, mandateId: w.mandate.id, offerId: off.id, item: off.item, category: '생활용품', amount: off.price + 1000 }, w.t + 120), w.t + 120), 'OFFER_MISMATCH');
  }],
  offerExpired: ['유효 시간 지난 제안으로 주문', (w) => {
    const { off } = offerSetup(w);
    const t = off.validUntil + 10;
    expectError(() => w.hub.handle(w.bAI.msg('ORDER', { sellerId: w.seller.id, mandateId: w.mandate.id, offerId: off.id, item: off.item, category: '생활용품', amount: off.price }, t), t), 'OFFER_EXPIRED');
  }],
  offerOverMax: ['요청 상한보다 비싼 판매자 제안', (w) => {
    const req = w.hub.handle(w.bAI.msg('REQUEST', { mandateId: w.mandate.id, category: '생활용품', maxPrice: w.amount, want: '시험 요청' }, w.t), w.t);
    expectError(() => w.s('OFFER', { requestId: req.id, item: w.product ? w.product.name : '시험 상품', price: w.amount + 1000, validUntil: w.t + 3600 }, w.t + 60), 'OVER_LIMIT');
  }]
};
function offerSetup(w) {
  const req = w.hub.handle(w.bAI.msg('REQUEST', { mandateId: w.mandate.id, category: '생활용품', maxPrice: w.amount, want: '시험 요청' }, w.t), w.t);
  const off = w.s('OFFER', { requestId: req.id, item: w.product ? w.product.name : '시험 상품', price: w.amount, deliverBy: w.t + 2 * DAY, validUntil: w.t + 3600 }, w.t + 60);
  if (!w.hub.outbox.some(x => x.type === 'NEW_REQUEST' && x.request === req.id)) throw new Error('판매자 AI에 요청 알림이 가지 않음');
  if (!w.hub.outbox.some(x => x.type === 'OFFER' && x.offer === off.id)) throw new Error('구매자 AI에 제안 알림이 가지 않음');
  return { req, off };
}

async function gatewaySelftest() {
  // 실제 ATCP Agent Gateway 자체 점검. 서버가 흐름을 돌려 보고 만든 기록은 모두 되돌린다.
  try {
    const cfg = fs.readFileSync(path.join(__dirname, '..', 'fosej-mall', 'public', 'supabase-config.js'), 'utf8');
    const url = (cfg.match(/url:\s*'([^']+)'/) || [])[1], key = (cfg.match(/anonKey:\s*'([^']+)'/) || [])[1];
    if (!url || !key) return null;
    const res = await fetch(url + '/rest/v1/rpc/atcp_gateway_selftest_v1', { method: 'POST', headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(20000) });
    if (res.status === 404) return null; // 아직 함수가 없으면 건너뜀
    const d = await res.json();
    if (!res.ok) return { result: '실패', problem: String(d.message || res.status).slice(0, 200) };
    if (d.skipped) return { result: '건너뜀', problem: '5분 안에 이미 점검함' };
    const bad = (d.checks || []).filter(c => c.ok !== true);
    return { result: bad.length || !d.completed ? '실패' : '통과', problem: bad.map(c => c.check + (c.error ? ': ' + c.error : '')).join(', ').slice(0, 200), count: (d.checks || []).length };
  } catch (e) { return { result: '확인 못 함', problem: String(e.message || e).slice(0, 200) }; }
}

async function main() {
  const now = new Date();
  const seed = Math.floor(now.getTime() / 1000);
  const r = rng(seed);
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'log.json');
  let log = { rows: [], runs: 0 };
  try { log = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 첫 실행 */ }
  const keys = Object.keys(CASES);
  // 이번 회차: 정상 거래는 꼭 넣고, 나머지는 겹치지 않게 무작위로
  const pick = ['normal', ...keys.filter(k => k !== 'normal').sort(() => r() - 0.5).slice(0, PER_RUN - 1)];
  const run = (log.runs || 0) + 1, at = kst(now), rows = [];
  const { fresh, all } = loadProducts();
  for (const k of pick) {
    const [label, fn, opts] = CASES[k];
    // 새로 등록된 상품을 4번 중 3번꼴로, 나머지는 기존 등록 상품에서 고른다
    const pool = fresh.length && (r() < 0.75 || !all.length) ? fresh : all;
    const product = pool.length ? pool[Math.floor(r() * pool.length)] : null;
    let result = '통과', problem = '';
    try { const w = world(r, opts, product); fn(w, r); invariants(w); }
    catch (e) { result = '실패'; problem = String(e.message || e).slice(0, 200); }
    rows.push({ at, run, case: label, product: product ? product.name : '', price: product ? product.price : null, result, problem, fix: '', kind: '시험용 가상 거래' });
  }
  const gw = await gatewaySelftest();
  if (gw) rows.push({ at, run, case: '실가동 가입판 자체 점검' + (gw.count ? ` (${gw.count}개 확인)` : ''), product: '', price: null, result: gw.result, problem: gw.problem || '', fix: '', kind: '가입판 자체 점검' });
  log.runs = run; log.updatedAt = at; log.seed = seed;
  log.rows = rows.reverse().concat(log.rows || []).slice(0, KEEP);
  fs.writeFileSync(file, JSON.stringify(log, null, 1) + '\n');
  const failed = rows.filter(x => x.result === '실패');
  console.log(`회차 ${run} · ${at} KST · ${rows.length}건 중 실패 ${failed.length}건`);
  for (const f of failed) console.log(`::error::${f.case}: ${f.problem}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\nfailed=${failed.length}\nat=${at}\n`);
  process.exitCode = 0; // 실패는 기록과 다음 단계에서 알린다
}
main();
