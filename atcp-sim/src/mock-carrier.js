'use strict';
// 가상 택배 조회(오라클). 판매자 말과 상관없이 택배사 기록만 돌려준다.
class MockCarrier {
  constructor() { this.parcels = new Map(); }
  set(carrier, tracking, status) { this.parcels.set(carrier + ':' + tracking, status); }
  lookup(carrier, tracking) { return this.parcels.get(carrier + ':' + tracking) || 'UNKNOWN'; }
}
module.exports = { MockCarrier };
