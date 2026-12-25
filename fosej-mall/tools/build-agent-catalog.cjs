'use strict';
// AI 에이전트가 읽는 상품 목록(atcp/catalog.json)을 쇼핑몰 상품 파일에서 만든다.
// 이 몰은 다른 판매처의 상품을 소개하는 홍보 쇼핑몰이라, 가격은 기록 시점의 참고 가격이고 구매는 원래 판매처에서 한다.
// 사용법: node fosej-mall/tools/build-agent-catalog.cjs
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const state = read(path.join(ROOT, 'fosej-mall/public/static-state.json'), { products: [] });
const check = read(path.join(ROOT, 'fosej-mall/public/link-check-state.json'), {});
const now = new Date();
const items = (state.products || []).filter(p => p && p.status === 'approved' && /^https:\/\//.test(p.url || '')).map(p => {
  const c = check[p.id] || {};
  const source = String(p.category || '').split(' · ')[0] || null;
  return {
    id: p.id,
    name: String(p.name || '').slice(0, 200),
    source,
    url: p.url,
    image: Array.isArray(p.images) && /^https:\/\//.test(p.images[0] || '') ? p.images[0] : null,
    price: Number(p.sellingPrice) > 0 ? Math.round(Number(p.sellingPrice)) : null,
    currency: 'KRW',
    priceRecordedAt: p.priceRecordedAt || null,
    soldOut: !!p.soldOut,
    linkCheck: c.last ? { result: c.last, day: c.lastDay } : null,
    addedAt: (p.autoImport && p.autoImport.day) || (p.created ? String(p.created).slice(0, 10) : null),
    new: !!p.autoImport
  };
});
const out = {
  name: '포스이제이몰 FOSEJ Mall 상품 목록 (AI 에이전트용)',
  generatedAt: now.toISOString(),
  count: items.length,
  notes: [
    '다른 판매처의 상품을 소개하는 목록입니다. 구매·결제·배송은 url의 원래 판매처에서 합니다.',
    'price는 priceRecordedAt 시점의 참고 가격입니다. 실제 가격·재고·배송비는 판매처에서 확인해야 합니다.',
    'linkCheck.result: ok(연결됨), unknown(판매처가 자동 접속을 막아 확인 못 함), skipped(판매처 robots.txt가 자동 접속을 막음).',
    'ATCP 안심거래로 이 상품을 거래하는 기능은 시험 운영 중이며 실제 주문을 받지 않습니다. 규격: https://suriking.kr/atcp/agents.json'
  ],
  items
};
fs.writeFileSync(path.join(ROOT, 'atcp/catalog.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`atcp/catalog.json · ${items.length}개`);
