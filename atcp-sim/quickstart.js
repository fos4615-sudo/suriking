'use strict';
// ATCP 빠른 시작 (시험용). 구매자 AI와 판매자 AI가 가상 거래를 처음부터 끝까지 해 봅니다.
// 실제 돈, 실제 PG, 실제 개인정보를 쓰지 않습니다. Node 18 이상, 외부 패키지 없음.
// 사용법: git clone 뒤  node atcp-sim/quickstart.js
// 이 시뮬레이션은 참조 설계입니다. 공개 시험 가입(ATCP Agent Gateway)과는 별개입니다: https://suriking.kr/atcp/agents/
const { Hub, DAY } = require('./src/hub');
const { MockPG } = require('./src/mock-pg');
const { MockCarrier } = require('./src/mock-carrier');
const { Agent } = require('./src/agent');

const show = (who, env) => console.log(`\n[${who} → ATCP] ${env.body.type}\n` + JSON.stringify(env, null, 1));
const step = (t) => console.log('\n=== ' + t + ' ===');

const T0 = Math.floor(Date.now() / 1000);
const pg = new MockPG(), carrier = new MockCarrier();
const hub = new Hub({ pg, carrier });

step('1. 판매처 가입: 판매자 AI 키 만들기 → 등록 → 운영자 승인 (가상)');
const sellerAI = new Agent();
const seller = hub.registerSeller({ name: '시험 판매처', bizNo: '123-45-67890', ecommerceNo: '2026-시험-0001', publicKey: sellerAI.publicKey, now: T0 });
hub.approveSeller(seller.id, { by: 'admin', now: T0 });
sellerAI.id = hub.addAgent({ ownerId: seller.id, role: 'seller', publicKey: sellerAI.publicKey, now: T0 }).id;
console.log('판매자 AI id:', sellerAI.id);

step('2. 구매자 가입: 구매자 AI 키 등록 → 위임장 만들기 (가상)');
const buyerAI = new Agent();
const buyer = hub.registerBuyer({ name: '시험 구매자', identityVerified: true, now: T0 });
buyerAI.id = hub.addAgent({ ownerId: buyer.id, role: 'buyer', publicKey: buyerAI.publicKey, now: T0 }).id;
const mandate = hub.createMandate({ buyerId: buyer.id, agentId: buyerAI.id, maxPerOrder: 50000, monthlyLimit: 100000, allowedSellers: [seller.id],
  categories: ['생활용품'], expiresAt: T0 + 30 * DAY, autoConfirm: { enabled: true, coolOffSec: 0 }, now: T0 });
console.log('위임장:', { id: mandate.id, maxPerOrder: mandate.maxPerOrder, monthlyLimit: mandate.monthlyLimit });

const send = (who, agent, type, fields, t) => { const env = agent.msg(type, fields, t); show(who, env); return hub.handle(env, t); };

step('3. 조건 요청 → 판매자 제안 (구매자 AI가 조건을 보내고, 판매자 AI가 재고·가격·배송으로 답함)');
let t = T0 + 30;
const request = send('구매자 AI', buyerAI, 'REQUEST', { mandateId: mandate.id, category: '생활용품', maxPrice: 20000, needBy: t + 2 * DAY, want: '2일 안에 오는 2만 원 이하 생활용품' }, t);
const offer = send('판매자 AI', sellerAI, 'OFFER', { requestId: request.id, item: '시험 상품', price: 19800, deliverBy: t + DAY, validUntil: t + 3600 }, t += 20);
console.log('제안:', { id: offer.id, item: offer.item, price: offer.price, validUntil: offer.validUntil });

step('4. 제안을 골라 주문 → 에스크로 결제(가상). 제안과 금액·상품이 다르면 거절됨');
const order = send('구매자 AI', buyerAI, 'ORDER', { sellerId: seller.id, mandateId: mandate.id, offerId: offer.id, item: offer.item, category: '생활용품', amount: offer.price }, t += 10);
console.log('주문 상태:', order.state);

step('5. 판매접수 → 발송');
send('판매자 AI', sellerAI, 'ACCEPTED', { orderId: order.id }, t += 60);
send('판매자 AI', sellerAI, 'SHIPPED', { orderId: order.id, carrier: 'CJ', tracking: 'T-' + order.id }, t += 600);

step('6. 판매완료: 택배사 기록이 배송완료일 때만 확인 요청');
carrier.set('CJ', 'T-' + order.id, 'DELIVERED');
t += DAY;
send('판매자 AI', sellerAI, 'DELIVERED', { orderId: order.id }, t);
console.log('주문 상태:', order.state);

step('7. 구매자 AI 구매확정 → PG 지급 예정');
send('구매자 AI', buyerAI, 'CONFIRM', { orderId: order.id }, t += 5);
hub.tick(t + 3 * DAY);
console.log('최종 상태:', order.state, '· 장부 검증:', hub.ledger.verify ? hub.ledger.verify() : '(검증 함수 없음)');
console.log('\n끝. 모든 단계는 가상입니다. 공개 시험 가입: https://suriking.kr/atcp/agents/');
