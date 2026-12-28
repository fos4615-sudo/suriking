'use strict';
// 매일 06시(한국시간) GitHub 자동 실행: 상품 링크 점검과 판매처별 신규 상품 등록.
// - 상품 정보는 판매처의 공개 페이지에서만 가져온다. 가입·로그인·제휴 신청은 하지 않는다.
// - 링크가 이틀 연속 "상품 없음·판매 종료"로 확인된 상품만 내린다. 삭제하지 않고 removed-products.json으로 옮긴다.
// - 판매처가 접속을 막거나 응답이 없는 경우는 실패로 세지 않는다.
// - 하루에 전체의 10%가 넘게 내려야 하면 아무것도 내리지 않고 멈춘 뒤 알린다.
// - daily-products.config.json 의 apply 가 false 면 점검과 후보만 기록하고 상품 목록은 바꾸지 않는다.
// 사용법: node fosej-mall/tools/daily-products.cjs
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SOURCES, identity, parse } = require('../daily-catalog.cjs');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const F = {
  config: path.join(ROOT, 'daily-products.config.json'),
  state: path.join(PUB, 'static-state.json'),
  check: path.join(PUB, 'link-check-state.json'),
  removed: path.join(PUB, 'removed-products.json'),
  report: path.join(PUB, 'daily-products-report.json'),
};
const UA = 'FOSEJMallLinkCheck/1.0 (+https://suriking.kr/about/)';
// 판매처는 매일 처음 상태로 다시 확인한다 (다니엘 12/28): 그날 robots.txt가 허용하고 접속되면 추가,
// 금지·거부되면 그날만 건너뛰고 기록. 막힌 곳을 우회하거나 억지로 접속하지 않는다.
const PER_SOURCE = 5, REMOVE_CAP = 0.10, TIMEOUT = 15000, HOST_GAP = 1200;
const GONE = ['존재하지 않는 상품', '존재하지 않거나', '판매가 종료', '판매종료된', '판매 종료된', '판매중지', '판매 중지', '삭제된 상품', '상품이 없습니다', '상품 정보가 없습니다', '페이지를 찾을 수 없', '요청하신 페이지를 찾을 수', '판매하지 않는 상품'];
const BLOCK = ['captcha', 'access denied', 'are you a robot', 'not a robot', 'verify you are human', 'cf-challenge', '로봇이 아닙니다', '비정상적인 접근', '보안 확인', '접속이 원활하지'];
// 화면에 보이는 글자만 남긴다 (스크립트·스타일·태그 제거) — 스크립트 속 문구로 잘못 판단하지 않도록
const visibleText = (h) => h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJSON = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n');
const now = new Date();
const day = new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(url) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { redirect: 'follow', signal: ac.signal, headers: { 'user-agent': UA, 'accept-language': 'ko-KR,ko;q=0.9' } });
    const buf = Buffer.from(await r.arrayBuffer());
    const head = buf.subarray(0, 8192).toString('latin1').toLowerCase();
    const enc = head.includes('euc-kr') || /auction\.co\.kr/.test(r.url) ? 'euc-kr' : 'utf-8';
    return { status: r.status, finalUrl: r.url, html: new TextDecoder(enc).decode(buf.subarray(0, 3000000)) };
  } finally { clearTimeout(t); }
}

// robots.txt: 판매처가 자동 접속을 막은 경로는 열지 않는다 (이 점검기 이름 또는 * 규칙).
const robotsCache = new Map();
const robotsWhy = new Map(); // 규칙 파일을 읽지 못한 이유 (차단과 구분하기 위해)
async function robotsRules(origin) {
  if (robotsCache.has(origin)) return robotsCache.get(origin);
  let rules = null; // null = 읽지 못함 → 열지 않음 (이유는 robotsWhy에 남김)
  try {
    const r = await get(origin + '/robots.txt');
    if (r.status >= 400 && r.status < 500) rules = [];          // robots.txt 없음 = 제한 없음
    else if (r.status !== 200) robotsWhy.set(origin, 'HTTP ' + r.status);
    else if (r.status === 200) {
      const groups = []; let cur = null, lastUA = false;
      for (const raw of r.html.split(/\r?\n/)) {
        const line = raw.replace(/#.*/, '').trim(); const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i); if (!m) continue;
        const k = m[1].toLowerCase(), v = m[2].trim();
        if (k === 'user-agent') { if (!lastUA) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastUA = true; }
        else { lastUA = false; if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', path: v }); }
      }
      const mine = groups.filter(g => g.agents.some(a => a !== '*' && 'fosejmalllinkcheck'.startsWith(a)));
      rules = (mine.length ? mine : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules);
    }
  } catch (e) { rules = null; robotsWhy.set(origin, e.name === 'AbortError' ? '응답 없음' : '연결 오류'); }
  robotsCache.set(origin, rules);
  return rules;
}
function pathMatch(pattern, p) {
  if (!pattern) return -1;
  const end = pattern.endsWith('$'); const body = end ? pattern.slice(0, -1) : pattern;
  const re = new RegExp('^' + body.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + (end ? '$' : ''));
  return re.test(p) ? body.length : -1;
}
// 'allow' | 'deny'(규칙상 금지) | 'unread'(규칙 파일을 읽지 못함 — 일시 오류일 수 있어 이번엔 열지 않음)
async function robotsCheck(url) {
  const u = new URL(url); const rules = await robotsRules(u.origin);
  if (rules === null) return 'unread';
  return (await robotsAllowed(url)) ? 'allow' : 'deny';
}
async function robotsAllowed(url) {
  const u = new URL(url); const rules = await robotsRules(u.origin);
  if (rules === null) return false;
  const p = u.pathname + u.search; let best = -1, allow = true;
  for (const r of rules) { const n = pathMatch(r.path, p); if (n > best || (n === best && n >= 0 && r.allow)) { best = n; allow = r.allow || r.path === ''; } }
  return allow;
}

// 상품 한 개의 연결 상태: ok | gone | unknown | skipped
async function checkLink(p) {
  try {
    const rb = await robotsCheck(p.url);
    if (rb === 'deny') return { result: 'skipped', why: '판매처 robots.txt가 자동 접속을 막음' };
    if (rb === 'unread') return { result: 'unknown', why: 'robots.txt를 읽지 못함 (' + (robotsWhy.get(new URL(p.url).origin) || '오류') + ')' };
    const r = await get(p.url);
    if (r.status === 404 || r.status === 410) return { result: 'gone', why: 'HTTP ' + r.status };
    if (r.status === 401 || r.status === 403 || r.status === 429 || r.status >= 500) return { result: 'unknown', why: 'HTTP ' + r.status + ' (접속 제한·오류)' };
    const text = visibleText(r.html); const low = text.toLowerCase();
    if (BLOCK.some(w => low.includes(w))) return { result: 'unknown', why: '자동 접속 확인 화면' };
    const hit = GONE.find(w => text.includes(w));
    if (hit) return { result: 'gone', why: '페이지 문구: ' + hit };
    if (r.status >= 200 && r.status < 300) return { result: 'ok', why: '' };
    return { result: 'unknown', why: 'HTTP ' + r.status };
  } catch (e) { return { result: 'unknown', why: e.name === 'AbortError' ? '응답 없음' : '연결 오류' }; }
}

async function linkCheck(products, checkState) {
  const byHost = new Map();
  for (const p of products.filter(x => x.status === 'approved')) {
    let h = ''; try { h = new URL(p.url).hostname; } catch { continue; }
    if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push(p);
  }
  const results = [];
  await Promise.all([...byHost.values()].map(async list => {
    const raw = [];
    for (const p of list) { raw.push(await checkLink(p)); await sleep(HOST_GAP); }
    // 같은 판매처 상품의 절반 넘게 '없음'이면 판매처 화면이 바뀐 것으로 보고 이날은 판단하지 않는다
    const goneN = raw.filter(x => x.result === 'gone').length;
    if (list.length >= 4 && goneN * 2 > list.length) for (const x of raw) if (x.result === 'gone') { x.result = 'unknown'; x.why = '같은 판매처 절반 넘게 없음으로 보여 판단 보류'; }
    for (let i = 0; i < list.length; i++) {
      const p = list[i], r = raw[i];
      // streak = '없음'으로 확인된 서로 다른 날 수 (중간에 '정상'이 나오면 0으로). 같은 날 여러 번 돌려도 하루로 센다.
      const prev = checkState[p.id] || { streak: 0 };
      let streak = prev.streak || 0, lastGoneDay = prev.lastGoneDay || '';
      if (r.result === 'gone') { if (lastGoneDay !== day) { streak += 1; lastGoneDay = day; } }
      else if (r.result === 'ok') { streak = 0; lastGoneDay = ''; }
      checkState[p.id] = { streak, last: r.result, why: r.why, lastDay: day, lastGoneDay };
      results.push({ id: p.id, name: p.name, url: p.url, ...r, streak });
    }
  }));
  return results;
}

// 옥션 인기 목록의 판매가: 상품 칸에서 지운 줄(정가)과 할인율을 빼고, 처음 나오는 'N원'을 판매가로 본다.
function auctionPrices(html) {
  const map = new Map();
  for (const m of html.matchAll(/<li\b[^>]*class="[^"]*box_best-item-wrap[^"]*"[^>]*data-id="([A-Za-z0-9]+)"[^>]*>([\s\S]*?)<\/li>/g)) {
    const text = m[2].replace(/<(del|s|strike)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+class="[^"]*(?:origin|before|del|discount|rate|sale-rate)[^"]*"[^>]*>[\s\S]*?<\/[a-z]+>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/할인율\s*[\d.]+\s*%/g, ' ').replace(/\s+/g, ' ');
    // 판매가는 정가보다 크지 않으므로, 남은 금액 중 가장 작은 값을 쓴다
    const nums = [...text.matchAll(/([\d]{1,3}(?:,\d{3})+|\d{3,8})\s*원/g)].map(x => Number(x[1].replace(/,/g, ''))).filter(v => v >= 100);
    const price = nums.length ? Math.min(...nums) : 0;
    if (price >= 100 && price <= 50000000) map.set('auction:' + m[1], price);
  }
  return map;
}

async function collectNew(products) {
  const seen = new Set(products.map(p => identity(p.url)));
  const out = [];
  for (const s of SOURCES) {
    const row = { id: s.id, name: s.name, status: 'ok', reason: '', candidates: 0, picks: [] };
    try {
      const rb = await robotsCheck(s.url);
      if (rb === 'deny') { row.status = 'blocked'; row.reason = '오늘 차단: 판매처 robots.txt가 자동 접속을 금지 (내일 다시 확인)'; out.push(row); await sleep(HOST_GAP); continue; }
      if (rb === 'unread') throw Object.assign(Error('robots.txt를 읽지 못함 (' + (robotsWhy.get(new URL(s.url).origin) || '오류') + ')'), { kind: 'temporary' });
      const r = await get(s.url);
      if (r.status === 401 || r.status === 403) throw Object.assign(Error('판매처가 접속을 거부 (HTTP ' + r.status + ')'), { kind: 'refused' });
      if (r.status !== 200) throw Object.assign(Error('HTTP ' + r.status), { kind: 'temporary' });
      const prices = s.id === 'auction' ? auctionPrices(r.html) : new Map();
      const all = parse(s, r.html).map(c => ({ ...c, price: c.price || prices.get(identity(c.url)) || null }));
      row.listPrices = Object.fromEntries(all.filter(c => c.price).map(c => [identity(c.url), c.price]));
      // 가격이 있는 상품만 새로 등록한다 (가격 없는 상품은 건너뛰고 다음 순위로)
      const items = all.filter(c => c.url && c.name && c.price && !seen.has(identity(c.url)));
      row.candidates = items.length;
      // 고르는 순서(다니엘 12/28): 1순위 인기상품(공개 인기 목록 순위가 높은 것), 2순위 저가상품.
      // 인기 상위 3개를 먼저 고르고, 남은 후보 중 가장 싼 상품으로 5개를 채운다.
      const byRank = items.slice().sort((a, b) => (a.rank || 999) - (b.rank || 999));
      const popular = byRank.slice(0, Math.min(3, PER_SOURCE));
      const cheap = byRank.slice(popular.length).sort((a, b) => a.price - b.price || (a.rank || 999) - (b.rank || 999)).slice(0, PER_SOURCE - popular.length);
      for (const c of popular.concat(cheap)) {
        seen.add(identity(c.url));
        row.picks.push({ name: String(c.name).slice(0, 200), url: c.url, image: /^https:\/\//.test(c.image || '') ? c.image : '', rank: c.rank || null, price: c.price || null });
      }
      if (!items.length) { row.status = 'unavailable'; row.reason = '공개 목록에서 새 상품을 찾지 못함'; }
    } catch (e) {
      const msg = e.name === 'AbortError' ? '응답 없음' : (e.message === 'fetch failed' ? '연결 오류' : (e.message || e.name));
      if (e.kind === 'refused') { row.status = 'refused'; row.reason = '접속 거부: ' + msg; }
      else { row.status = 'error'; row.reason = '일시 오류: ' + msg; }
    }
    out.push(row);
    await sleep(HOST_GAP);
  }
  return out;
}

function toProduct(src, pick, ownerId) {
  const at = now.toISOString();
  return {
    id: crypto.createHash('sha256').update(pick.url).digest('hex').slice(0, 32),
    name: pick.name, category: `${src.name} · 인기 목록`, hubDomain: 'goods', url: pick.url,
    images: pick.image ? [pick.image] : [], status: 'approved', ownerId, created: at, revision: 1, reviewedAt: '', reviewNote: '',
    apiVerification: null,
    autoImport: { day, source: src.id, sourceUrl: (SOURCES.find(s => s.id === src.id) || {}).url, rank: pick.rank, checkedAt: at },
    sellingPrice: pick.price, priceLabel: null, priceRecordedAt: pick.price ? at : null,
    description: `${day} ${src.name} 공개 베스트 목록 ${pick.rank || ''}번째 상품입니다. 가격·옵션·배송비·재고는 판매처에서 확인해 주세요.`.replace('  ', ' ')
  };
}

async function main() {
  const config = readJSON(F.config, { apply: false });
  // applyFrom(YYYY-MM-DD, 한국시간)보다 이른 날에는 점검만 한다
  if (config.apply && config.applyFrom && day < config.applyFrom) { console.log(`실제 반영은 ${config.applyFrom}부터라 오늘은 점검만 합니다.`); config.apply = false; }
  const state = readJSON(F.state, null);
  if (!state || !Array.isArray(state.products)) throw new Error('상품 파일을 읽지 못함');
  const checkState = readJSON(F.check, {});
  const removedFile = readJSON(F.removed, { products: [] });
  const products = state.products;
  const total = products.filter(p => p.status === 'approved').length;

  const links = await linkCheck(products, checkState);
  const candidates = links.filter(r => r.streak >= 2);
  const cap = Math.floor(total * REMOVE_CAP);
  const halted = candidates.length > cap;
  const sources = await collectNew(products);

  let removed = [], added = [];
  if (config.apply && !halted && candidates.length) {
    const ids = new Set(candidates.map(c => c.id));
    removed = products.filter(p => ids.has(p.id));
    state.products = products.filter(p => !ids.has(p.id));
    removedFile.products = removed.map(p => ({ ...p, removedAt: now.toISOString(), removedReason: (links.find(l => l.id === p.id) || {}).why })).concat(removedFile.products || []);
    for (const id of ids) delete checkState[id];
  }
  // 이미 등록된 자동 등록 상품 중 가격이 빈 것은 오늘 공개 목록의 판매가로 채운다
  let priced = [];
  if (config.apply) {
    const listPrices = Object.assign({}, ...sources.map(x => x.listPrices || {}));
    for (const p of state.products) {
      if (p.autoImport && !(Number(p.sellingPrice) > 0)) {
        const v = listPrices[identity(p.url)];
        if (v) { p.sellingPrice = v; p.priceRecordedAt = now.toISOString(); priced.push(p.name); }
      }
    }
  }
  if (config.apply) {
    const ownerId = (products.find(p => p.ownerId) || {}).ownerId || '';
    const fresh = [];
    for (const s of sources) for (const pk of s.picks) fresh.push(toProduct(s, pk, ownerId));
    const have = new Set(state.products.map(p => p.id));
    added = fresh.filter(p => !have.has(p.id)).sort((a, b) => (Number(a.sellingPrice) || Infinity) - (Number(b.sellingPrice) || Infinity));
    state.products = added.concat(state.products); // 새 상품을 맨 앞에, 그 안에서는 낮은 가격 먼저
    if (state.summary) state.summary.productCount = state.products.length;
    if (state.preview) state.preview.productsRefreshedAt = day;
  }

  const report = {
    day, ranAt: now.toISOString(), apply: !!config.apply,
    linkCheck: { checked: links.length, ok: links.filter(r => r.result === 'ok').length, gone: links.filter(r => r.result === 'gone').length,
      unknown: links.filter(r => r.result === 'unknown').length,
      skipped: links.filter(r => r.result === 'skipped').length,
      byHost: Object.values(links.reduce((a, r) => { const h = new URL(r.url).hostname; const k = h + '|' + r.result + '|' + r.why; a[k] = a[k] || { host: h, result: r.result, why: r.why, count: 0 }; a[k].count++; return a; }, {})),
      skippedByHost: Object.entries(links.filter(r => r.result === 'skipped').reduce((a, r) => { const h = new URL(r.url).hostname; a[h] = (a[h] || 0) + 1; return a; }, {})).map(([host, count]) => ({ host, count })),
      removeCandidates: candidates.length, cap, halted, removed: removed.length,
      goneList: links.filter(r => r.result === 'gone').map(r => ({ name: r.name, why: r.why, streak: r.streak })).slice(0, 200),
      unknownByHost: Object.entries(links.filter(r => r.result === 'unknown').reduce((a, r) => { const h = new URL(r.url).hostname; a[h] = (a[h] || 0) + 1; return a; }, {})).map(([host, count]) => ({ host, count })) },
    pricedExisting: priced, sources: sources.map(s => ({ name: s.name, status: s.status, reason: s.reason, candidates: s.candidates, picks: s.picks.map(p => p.name), added: config.apply ? s.picks.length : 0 })),
    added: added.length, productCount: state.products.length
  };
  writeJSON(F.check, checkState);
  writeJSON(F.report, report);
  if (config.apply) { writeJSON(F.state, state); writeJSON(F.removed, removedFile); }

  console.log(`${day} · ${config.apply ? '반영' : '점검만'} · 링크 ${report.linkCheck.checked}개 (정상 ${report.linkCheck.ok}, 없음 ${report.linkCheck.gone}, 확인불가 ${report.linkCheck.unknown}, robots로 건너뜀 ${report.linkCheck.skipped}) · 내릴 후보 ${candidates.length}/${cap} · 내림 ${removed.length} · 새 상품 ${added.length}`);
  for (const s of report.sources) console.log(` - ${s.name}: ${s.status} ${s.reason} 후보 ${s.candidates}, 고른 상품 ${s.picks.length}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `halted=${halted}\napply=${!!config.apply}\nremoved=${removed.length}\nadded=${added.length}\nday=${day}\n`);
  if (halted) console.log(`::error::내릴 후보 ${candidates.length}개가 하루 상한 ${cap}개(10%)를 넘어 아무것도 내리지 않고 멈췄습니다.`);
}
main().catch(e => { console.error(e); process.exit(1); });
