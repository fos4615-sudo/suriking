'use strict';
// 가상 PG 에스크로. 국내 PG 규칙을 흉내 낸다:
// - 돈을 움직이는 주체는 PG. 판매자 지급(정산)은 "구매확정" 뒤에만.
// - 구매확정은 구매자 확정 또는 PG 자동확정(배송완료 후 N일).
// - 판매자 취소는 즉시, 구매자 취소(거절)는 판매자 확인 필요.
// 실제 돈, 실제 PG 계정, 실제 카드 정보는 전혀 쓰지 않는다.
class MockPG {
  constructor({ autoConfirmDays = 3, settleDelayDays = 2 } = {}) {
    this.payments = new Map(); this.autoConfirmDays = autoConfirmDays; this.settleDelayDays = settleDelayDays; this.n = 0;
  }
  createPayment({ orderId, amount, now }) {
    const id = 'pg_' + (++this.n);
    this.payments.set(id, { id, orderId, amount, status: 'PAID', paidAt: now, history: [['PAID', now]] });
    return this.payments.get(id);
  }
  get(id) { return this.payments.get(id); }
  registerDelivery(id, { carrier, tracking, now }) {
    const p = this.mustBe(id, ['PAID']); p.status = 'SHIPPED'; p.carrier = carrier; p.tracking = tracking; p.history.push(['SHIPPED', now]); return p;
  }
  markDelivered(id, now) { const p = this.mustBe(id, ['SHIPPED']); p.status = 'DELIVERED'; p.deliveredAt = now; p.history.push(['DELIVERED', now]); return p; }
  confirmPurchase(id, { by, now }) {
    const p = this.mustBe(id, ['DELIVERED', 'SHIPPED', 'REJECT_REQUESTED']); p.status = 'CONFIRMED'; p.confirmedBy = by; p.confirmedAt = now;
    p.settleAt = now + this.settleDelayDays * 86400; p.history.push(['CONFIRMED:' + by, now]); return p;
  }
  rejectPurchase(id, { now }) { // 구매거절 요청: 자동확정을 멈춘다(실제 PG에서는 판매자 확인 절차가 따름)
    const p = this.mustBe(id, ['PAID', 'SHIPPED', 'DELIVERED']); p.prevStatus = p.status; p.status = 'REJECT_REQUESTED'; p.history.push(['REJECT_REQUESTED', now]); return p;
  }
  cancel(id, { reason, now }) {
    const p = this.mustBe(id, ['PAID', 'SHIPPED', 'DELIVERED', 'REJECT_REQUESTED']); p.status = 'CANCELLED'; p.reason = reason; p.history.push(['CANCELLED', now]); return p;
  }
  tick(now) { // PG 자동확정과 정산 처리. 바뀐 결제를 돌려준다.
    const changed = [];
    for (const p of this.payments.values()) {
      if (p.status === 'DELIVERED' && now >= p.deliveredAt + this.autoConfirmDays * 86400) { this.confirmPurchase(p.id, { by: 'pg-auto', now }); changed.push(p); }
      if (p.status === 'CONFIRMED' && now >= p.settleAt) { p.status = 'SETTLED'; p.settledAt = now; p.history.push(['SETTLED', now]); changed.push(p); }
    }
    return changed;
  }
  mustBe(id, states) {
    const p = this.payments.get(id); if (!p) throw new Error('결제 없음');
    if (!states.includes(p.status)) throw new Error(`결제 상태 ${p.status}에서는 할 수 없음`);
    return p;
  }
}
module.exports = { MockPG };
