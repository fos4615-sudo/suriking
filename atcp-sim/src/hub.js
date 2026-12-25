'use strict';
// ATCP 중계 허브 시뮬레이션 (v0.2)
// 구매자 AI와 판매자 AI가 서명된 메시지를 주고받고, ATCP가 위임장·서명·결제 상태·택배 기록을
// 확인해 장부에 남긴다. 돈은 ATCP가 맡지 않고 (가상) PG 에스크로가 움직인다.
// 실제 돈, 실제 PG, 실제 개인정보는 쓰지 않는다.
const crypto = require('node:crypto');
const { verify } = require('./crypto');
const { Ledger } = require('./ledger');

const DAY = 86400;
const MAX_SKEW = 300; // 메시지 시각 허용 오차(초)

class ATCPError extends Error {
  constructor(code, msg) { super(msg); this.code = code; }
}
const fail = (code, msg) => { throw new ATCPError(code, msg); };
const id = (p) => p + '_' + crypto.randomBytes(6).toString('hex');

class Hub {
  /**
   * @param {object} o
   * @param {import('./mock-pg').MockPG} o.pg
   * @param {import('./mock-carrier').MockCarrier} o.carrier
   * @param {'verified'|'seller-message'} [o.releaseRule] verified: 택배 기록 확인 + 구매자 AI 확정(기본)
   *        seller-message: 판매자 완료 메시지만으로 구매확정(위험 비교용)
   */
  constructor({ pg, carrier, releaseRule = 'verified', deadlines = {} }) {
    this.pg = pg; this.carrier = carrier; this.releaseRule = releaseRule;
    this.deadlines = { acceptSec: 1 * DAY, shipSec: 2 * DAY, deliverSec: 7 * DAY, ...deadlines };
    this.sellers = new Map(); this.buyers = new Map(); this.agents = new Map();
    this.mandates = new Map(); this.orders = new Map(); this.nonces = new Set();
    this.requests = new Map(); this.offers = new Map();
    this.ledger = new Ledger(); this.outbox = [];
  }

  // ---------- 등록 ----------
  registerSeller({ name, bizNo, ecommerceNo, publicKey, now }) {
    if (!name || !/^\d{3}-\d{2}-\d{5}$/.test(bizNo || '')) fail('BAD_SELLER', '사업자등록번호 형식이 맞지 않음');
    if (!ecommerceNo) fail('BAD_SELLER', '통신판매업 신고번호 필요');
    if (!publicKey) fail('BAD_SELLER', '판매자 AI 공개키 필요');
    const s = { id: id('sel'), name, bizNo, ecommerceNo, publicKey, status: 'pending', tier: 'basic' };
    this.sellers.set(s.id, s);
    this.ledger.append('SELLER_REGISTERED', { seller: s.id, name }, now);
    return s;
  }
  approveSeller(sellerId, { by, now }) { // 사람(운영자)이 서류를 보고 승인
    const s = this.sellers.get(sellerId) || fail('NO_SELLER', '판매처 없음');
    if (by !== 'admin') fail('FORBIDDEN', '운영자만 승인');
    s.status = 'active';
    this.ledger.append('SELLER_APPROVED', { seller: s.id, by }, now);
    return s;
  }
  suspendSeller(sellerId, { by, reason, now }) {
    const s = this.sellers.get(sellerId) || fail('NO_SELLER', '판매처 없음');
    if (by !== 'admin') fail('FORBIDDEN', '운영자만 정지');
    s.status = 'suspended';
    this.ledger.append('SELLER_SUSPENDED', { seller: s.id, reason }, now);
  }
  registerBuyer({ name, identityVerified, now }) {
    if (!identityVerified) fail('NOT_VERIFIED', '본인인증을 마친 사람만 AI에게 구매를 맡길 수 있음');
    const b = { id: id('buy'), name };
    this.buyers.set(b.id, b);
    this.ledger.append('BUYER_REGISTERED', { buyer: b.id }, now);
    return b;
  }
  addAgent({ ownerId, role, publicKey, now }) {
    const owner = role === 'buyer' ? this.buyers.get(ownerId) : this.sellers.get(ownerId);
    if (!owner) fail('NO_OWNER', 'AI의 주인이 등록되어 있지 않음');
    const a = { id: id(role === 'buyer' ? 'bai' : 'sai'), role, ownerId, publicKey, active: true };
    this.agents.set(a.id, a);
    if (role === 'seller') owner.agentId = a.id;
    this.ledger.append('AGENT_REGISTERED', { agent: a.id, role, owner: ownerId }, now);
    return a;
  }
  /** 구매자(사람)가 자기 AI에게 맡기는 범위. 위임장 원문의 해시가 장부에 남는다. */
  createMandate({ buyerId, agentId, maxPerOrder, monthlyLimit, allowedSellers, categories, expiresAt, autoConfirm, now }) {
    const a = this.agents.get(agentId);
    if (!a || a.ownerId !== buyerId || a.role !== 'buyer') fail('BAD_MANDATE', '이 구매자의 AI가 아님');
    if (!(maxPerOrder > 0) || !(monthlyLimit >= maxPerOrder)) fail('BAD_MANDATE', '한도 값이 맞지 않음');
    if (!(expiresAt > now)) fail('BAD_MANDATE', '기한이 이미 지남');
    const m = { id: id('man'), buyerId, agentId, maxPerOrder, monthlyLimit, allowedSellers: allowedSellers || [], categories: categories || [],
      expiresAt, autoConfirm: { enabled: !!(autoConfirm && autoConfirm.enabled), coolOffSec: (autoConfirm && autoConfirm.coolOffSec) || 0 },
      spent: 0, revoked: false };
    this.mandates.set(m.id, m);
    this.ledger.append('MANDATE_CREATED', { mandate: m.id, buyer: buyerId, agent: agentId, maxPerOrder, monthlyLimit, expiresAt }, now);
    return m;
  }
  revokeMandate(mandateId, { buyerId, now }) {
    const m = this.mandates.get(mandateId);
    if (!m || m.buyerId !== buyerId) fail('BAD_MANDATE', '본인 위임장이 아님');
    m.revoked = true;
    this.ledger.append('MANDATE_REVOKED', { mandate: m.id }, now);
  }

  // ---------- 메시지 처리 ----------
  /** @param {{body:object, sig:string}} env 서명된 메시지 */
  handle(env, now) {
    const { body, sig } = env || {};
    if (!body || !sig) fail('BAD_MESSAGE', '메시지 형식 오류');
    const agent = this.agents.get(body.from) || fail('UNKNOWN_AGENT', '등록되지 않은 AI');
    if (!agent.active) fail('UNKNOWN_AGENT', '정지된 AI');
    if (!verify(body, sig, agent.publicKey)) fail('BAD_SIGNATURE', '서명이 맞지 않음');
    if (Math.abs(now - body.ts) > MAX_SKEW) fail('STALE', '메시지 시각이 너무 다름');
    const key = agent.id + ':' + body.nonce;
    if (!body.nonce || this.nonces.has(key)) fail('REPLAY', '이미 처리한 메시지');
    this.nonces.add(key);
    const handlers = {
      buyer: { REQUEST: this.onRequest, ORDER: this.onOrder, CONFIRM: this.onConfirm, DISPUTE: this.onDispute },
      seller: { OFFER: this.onOffer, ACCEPTED: this.onAccepted, SHIPPED: this.onShipped, DELIVERED: this.onDelivered, CANCEL: this.onSellerCancel },
    };
    const fn = handlers[agent.role][body.type] || fail('BAD_TYPE', '이 AI가 보낼 수 없는 메시지');
    return fn.call(this, agent, body, now);
  }

  // ---------- 조건 요청 → 판매자 제안 (에이전틱 커머스의 '조건 전달 → 재고·가격 응답 → 비교' 단계) ----------
  checkMandate(agent, mandateId, now) {
    const m = this.mandates.get(mandateId);
    if (!m || m.agentId !== agent.id) fail('NO_MANDATE', '이 AI의 위임장이 아님');
    if (m.revoked) fail('MANDATE_REVOKED', '취소된 위임장');
    if (now > m.expiresAt) fail('MANDATE_EXPIRED', '위임장 기한 지남');
    return m;
  }

  onRequest(agent, b, now) {
    const m = this.checkMandate(agent, b.mandateId, now);
    if (!(b.maxPrice > 0) || b.maxPrice > m.maxPerOrder) fail('OVER_LIMIT', '요청 상한이 위임장 1회 한도를 넘음');
    if (m.categories.length && !m.categories.includes(b.category)) fail('NOT_ALLOWED', '맡기지 않은 품목');
    const r = { id: id('req'), buyerAgent: agent.id, mandateId: m.id, category: b.category, maxPrice: b.maxPrice,
      needBy: b.needBy || null, want: String(b.want || '').slice(0, 200), openUntil: now + DAY, createdAt: now };
    this.requests.set(r.id, r);
    this.ledger.append('REQUEST_OPENED', { request: r.id, category: r.category, maxPrice: r.maxPrice }, now);
    for (const s of this.sellers.values()) {
      if (s.status !== 'active' || !s.agentId) continue;
      if (m.allowedSellers.length && !m.allowedSellers.includes(s.id)) continue;
      this.outbox.push({ to: s.agentId, type: 'NEW_REQUEST', request: r.id, at: now, category: r.category, maxPrice: r.maxPrice, needBy: r.needBy, want: r.want });
    }
    return r;
  }

  onOffer(agent, b, now) {
    const r = this.requests.get(b.requestId) || fail('BAD_OFFER', '없는 요청');
    if (now > r.openUntil) fail('OFFER_EXPIRED', '마감된 요청');
    const s = this.sellers.get(agent.ownerId);
    if (!s || s.status !== 'active') fail('SELLER_NOT_ACTIVE', '승인된 판매처가 아님');
    const m = this.mandates.get(r.mandateId);
    if (m.allowedSellers.length && !m.allowedSellers.includes(s.id)) fail('NOT_ALLOWED', '맡기지 않은 판매처');
    if (!(b.price > 0) || b.price > r.maxPrice) fail('OVER_LIMIT', '요청 상한보다 비싼 제안');
    if (!b.item) fail('BAD_INPUT', '상품 이름 필요');
    if (!(b.validUntil > now) || b.validUntil > now + DAY) fail('BAD_INPUT', '제안 유효 시간은 24시간 안');
    const o = { id: id('off'), requestId: r.id, sellerId: s.id, sellerAgent: agent.id, item: String(b.item).slice(0, 200), price: b.price,
      category: r.category, deliverBy: b.deliverBy || null, validUntil: b.validUntil, used: false, createdAt: now };
    this.offers.set(o.id, o);
    this.ledger.append('OFFER_MADE', { request: r.id, offer: o.id, seller: s.id, price: o.price }, now);
    this.outbox.push({ to: r.buyerAgent, type: 'OFFER', request: r.id, offer: o.id, at: now, item: o.item, price: o.price, deliverBy: o.deliverBy, validUntil: o.validUntil });
    return o;
  }

  onOrder(agent, b, now) {
    // 제안을 고른 주문이면 제안과 똑같은지 확인한다 (보여 준 그대로 결제)
    let offer = null;
    if (b.offerId) {
      offer = this.offers.get(b.offerId) || fail('BAD_OFFER', '없는 제안');
      const r = this.requests.get(offer.requestId);
      if (r.buyerAgent !== agent.id || r.mandateId !== b.mandateId) fail('BAD_OFFER', '이 AI의 요청에 대한 제안이 아님');
      if (offer.used) fail('BAD_OFFER', '이미 주문한 제안');
      if (now > offer.validUntil) fail('OFFER_EXPIRED', '유효 시간이 지난 제안');
      if (offer.sellerId !== b.sellerId || offer.price !== b.amount || offer.item !== b.item || offer.category !== b.category)
        fail('OFFER_MISMATCH', '제안과 주문 내용이 다름');
    }
    const m = this.mandates.get(b.mandateId);
    if (!m || m.agentId !== agent.id) fail('NO_MANDATE', '이 AI의 위임장이 아님');
    if (m.revoked) fail('MANDATE_REVOKED', '취소된 위임장');
    if (now > m.expiresAt) fail('MANDATE_EXPIRED', '위임장 기한 지남');
    if (!(b.amount > 0) || b.amount > m.maxPerOrder) fail('OVER_LIMIT', '1회 한도 초과');
    if (m.spent + b.amount > m.monthlyLimit) fail('OVER_LIMIT', '월 한도 초과');
    if (m.categories.length && !m.categories.includes(b.category)) fail('NOT_ALLOWED', '맡기지 않은 품목');
    const s = this.sellers.get(b.sellerId);
    if (!s || s.status !== 'active') fail('SELLER_NOT_ACTIVE', '승인된 판매처가 아님');
    if (m.allowedSellers.length && !m.allowedSellers.includes(s.id)) fail('NOT_ALLOWED', '맡기지 않은 판매처');
    const o = { id: id('ord'), buyerId: m.buyerId, buyerAgent: agent.id, sellerId: s.id, mandateId: m.id,
      item: b.item, category: b.category, amount: b.amount, offerId: offer ? offer.id : null, state: 'CREATED', createdAt: now, times: { created: now } };
    // 실제로는 구매자가 PG 결제창이나 PG가 발급한 정기결제 키로 결제한다. ATCP는 돈을 받지 않는다.
    const p = this.pg.createPayment({ orderId: o.id, amount: o.amount, now });
    o.pgId = p.id; o.state = 'PAID'; o.times.paid = now;
    o.acceptBy = now + this.deadlines.acceptSec;
    m.spent += o.amount;
    if (offer) offer.used = true;
    this.orders.set(o.id, o);
    this.log('ORDER_PAID', o, now, { amount: o.amount, item: o.item, mandate: m.id });
    this.notify(s.agentId, 'NEW_ORDER', o, now, { item: o.item, amount: o.amount, paid: true });
    return o;
  }

  onAccepted(agent, b, now) {
    const o = this.sellerOrder(agent, b.orderId);
    this.need(o, ['PAID']);
    if (this.pg.get(o.pgId).status !== 'PAID') fail('NOT_PAID', '에스크로 결제가 확인되지 않음');
    o.state = 'ACCEPTED'; o.times.accepted = now; o.shipBy = now + this.deadlines.shipSec;
    this.log('ORDER_ACCEPTED', o, now);
    this.notify(o.buyerAgent, 'ORDER_ACCEPTED', o, now);
    return o;
  }

  onShipped(agent, b, now) {
    const o = this.sellerOrder(agent, b.orderId);
    this.need(o, ['ACCEPTED']);
    if (!b.carrier || !b.tracking) fail('BAD_INPUT', '택배사와 송장번호 필요');
    this.pg.registerDelivery(o.pgId, { carrier: b.carrier, tracking: b.tracking, now });
    o.carrier = b.carrier; o.tracking = b.tracking; o.state = 'SHIPPED'; o.times.shipped = now;
    o.deliverBy = now + this.deadlines.deliverSec;
    this.log('ORDER_SHIPPED', o, now, { carrier: b.carrier, trackingHash: require('./crypto').sha256(b.tracking) });
    this.notify(o.buyerAgent, 'ORDER_SHIPPED', o, now, { carrier: b.carrier });
    return o;
  }

  onDelivered(agent, b, now) {
    const o = this.sellerOrder(agent, b.orderId);
    this.need(o, ['SHIPPED', 'HOLD']);
    o.times.claimed = now;
    if (this.releaseRule === 'seller-message') {
      // 위험 비교용: 판매자 말만 믿고 바로 구매확정
      this.pg.markDelivered(o.pgId, now);
      this.pg.confirmPurchase(o.pgId, { by: 'atcp-on-seller-message', now });
      o.state = 'CONFIRMED'; o.times.confirmed = now;
      this.log('CONFIRMED_ON_SELLER_MESSAGE', o, now);
      this.notify(o.buyerAgent, 'PURCHASE_CONFIRMED', o, now);
      this.notify(agent.id, 'PURCHASE_CONFIRMED', o, now);
      return o;
    }
    return this.checkCarrier(o, now);
  }

  /** 택배사 기록이 배송완료일 때만 다음 단계로. 아니면 보류하고 다시 확인한다. */
  checkCarrier(o, now) {
    const st = this.carrier.lookup(o.carrier, o.tracking);
    if (st !== 'DELIVERED') {
      if (o.state !== 'HOLD') {
        o.state = 'HOLD'; o.holdReason = '택배 기록 미확인(' + st + ')';
        this.log('HOLD_CARRIER_MISMATCH', o, now, { carrier: st });
        this.notify(o.buyerAgent, 'HOLD', o, now, { reason: o.holdReason });
        this.notify(this.sellers.get(o.sellerId).agentId, 'HOLD', o, now, { reason: o.holdReason });
      }
      return o;
    }
    this.pg.markDelivered(o.pgId, now);
    o.state = 'DELIVERED_VERIFIED'; o.times.verified = now; o.holdReason = undefined;
    this.log('DELIVERY_VERIFIED', o, now, { source: 'carrier' });
    const m = this.mandates.get(o.mandateId);
    this.notify(o.buyerAgent, 'CONFIRM_REQUEST', o, now, { autoConfirm: m.autoConfirm });
    return o;
  }

  onConfirm(agent, b, now) {
    const o = this.buyerOrder(agent, b.orderId);
    this.need(o, ['DELIVERED_VERIFIED']);
    const m = this.mandates.get(o.mandateId);
    if (now < o.times.verified + m.autoConfirm.coolOffSec && !b.byHuman) fail('TOO_EARLY', '위임장의 확인 대기 시간이 남음');
    this.pg.confirmPurchase(o.pgId, { by: b.byHuman ? 'buyer' : 'buyer-ai', now });
    o.state = 'CONFIRMED'; o.times.confirmed = now;
    this.log('PURCHASE_CONFIRMED', o, now, { by: b.byHuman ? 'buyer' : 'buyer-ai' });
    this.notify(this.sellers.get(o.sellerId).agentId, 'PURCHASE_CONFIRMED', o, now, { settleAt: this.pg.get(o.pgId).settleAt });
    return o;
  }

  onDispute(agent, b, now) {
    const o = this.buyerOrder(agent, b.orderId);
    this.need(o, ['PAID', 'ACCEPTED', 'SHIPPED', 'HOLD', 'DELIVERED_VERIFIED']);
    // PG에 구매거절을 알려 자동확정을 멈춘다. 이걸 빠뜨리면 ATCP가 분쟁 중이어도 PG가 정산해 버린다.
    this.pg.rejectPurchase(o.pgId, { now });
    o.prevState = o.state; o.state = 'DISPUTED'; o.disputeReason = String(b.reason || '').slice(0, 200);
    this.log('DISPUTED', o, now, { reason: o.disputeReason });
    this.notify(this.sellers.get(o.sellerId).agentId, 'DISPUTED', o, now);
    this.notify('admin', 'DISPUTE_REVIEW', o, now);
    return o;
  }

  onSellerCancel(agent, b, now) {
    const o = this.sellerOrder(agent, b.orderId);
    this.need(o, ['PAID', 'ACCEPTED', 'SHIPPED', 'HOLD']);
    this.pg.cancel(o.pgId, { reason: 'seller-cancel', now });
    this.refunded(o, now, 'seller-cancel');
    return o;
  }

  // ---------- 사람이 하는 일 ----------
  resolveDispute(orderId, { by, decision, now }) {
    if (by !== 'admin') fail('FORBIDDEN', '운영자만 분쟁을 결정');
    const o = this.orders.get(orderId); this.need(o, ['DISPUTED']);
    if (decision === 'refund') { this.pg.cancel(o.pgId, { reason: 'dispute', now }); this.refunded(o, now, 'dispute'); }
    else if (decision === 'confirm') {
      this.pg.confirmPurchase(o.pgId, { by: 'admin-dispute', now }); o.state = 'CONFIRMED'; o.times.confirmed = now;
      this.log('DISPUTE_CONFIRMED', o, now);
    } else fail('BAD_INPUT', '결정은 refund 또는 confirm');
    return o;
  }
  approveRefund(orderId, { by, now }) {
    if (by !== 'admin') fail('FORBIDDEN', '운영자만 환불 승인');
    const o = this.orders.get(orderId); this.need(o, ['REFUND_NEEDED']);
    this.pg.cancel(o.pgId, { reason: 'deadline', now });
    this.refunded(o, now, 'deadline');
    return o;
  }

  // ---------- 시간 흐름 ----------
  tick(now) {
    for (const p of this.pg.tick(now)) {
      const o = this.orders.get(p.orderId); if (!o) continue;
      if (p.status === 'CONFIRMED' && o.state !== 'CONFIRMED') {
        o.state = 'CONFIRMED'; o.times.confirmed = now; this.log('PG_AUTO_CONFIRMED', o, now);
        this.notify(this.sellers.get(o.sellerId).agentId, 'PURCHASE_CONFIRMED', o, now, { by: 'pg-auto' });
      }
      if (p.status === 'SETTLED') {
        o.state = 'SETTLED'; o.times.settled = now;
        this.log('SETTLED', o, now, { amount: o.amount });
        this.notify(this.sellers.get(o.sellerId).agentId, 'SETTLED', o, now, { amount: o.amount });
        this.notify(o.buyerAgent, 'DEAL_COMPLETE', o, now);
      }
    }
    for (const o of this.orders.values()) {
      if (o.state === 'HOLD') this.checkCarrier(o, now);
      const late = (o.state === 'PAID' && now > o.acceptBy) || (o.state === 'ACCEPTED' && now > o.shipBy)
        || ((o.state === 'SHIPPED' || o.state === 'HOLD') && now > o.deliverBy);
      if (late) {
        o.state = 'REFUND_NEEDED'; this.log('REFUND_NEEDED', o, now);
        this.notify('admin', 'REFUND_APPROVAL', o, now); this.notify(o.buyerAgent, 'REFUND_PENDING', o, now);
      }
    }
  }

  // ---------- 도우미 ----------
  refunded(o, now, reason) {
    o.state = 'REFUNDED'; o.times.refunded = now;
    this.mandates.get(o.mandateId).spent -= o.amount;
    this.log('REFUNDED', o, now, { reason });
    this.notify(o.buyerAgent, 'REFUNDED', o, now); this.notify(this.sellers.get(o.sellerId).agentId, 'REFUNDED', o, now);
  }
  sellerOrder(agent, orderId) {
    const o = this.orders.get(orderId) || fail('NO_ORDER', '주문 없음');
    if (this.sellers.get(o.sellerId).agentId !== agent.id) fail('FORBIDDEN', '이 판매자의 주문이 아님');
    if (this.sellers.get(o.sellerId).status !== 'active') fail('SELLER_NOT_ACTIVE', '정지된 판매처');
    return o;
  }
  buyerOrder(agent, orderId) {
    const o = this.orders.get(orderId) || fail('NO_ORDER', '주문 없음');
    if (o.buyerAgent !== agent.id) fail('FORBIDDEN', '이 구매자 AI의 주문이 아님');
    return o;
  }
  need(o, states) { if (!o) fail('NO_ORDER', '주문 없음'); if (!states.includes(o.state)) fail('BAD_STATE', `지금 상태(${o.state})에서는 할 수 없음`); }
  log(type, o, now, extra = {}) { this.ledger.append(type, { order: o.id, state: o.state, ...extra }, now); }
  notify(to, type, o, now, extra = {}) { this.outbox.push({ to, type, order: o.id, at: now, ...extra }); }
}

module.exports = { Hub, ATCPError, DAY };
