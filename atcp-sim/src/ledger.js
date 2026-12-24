'use strict';
// 해시로 이어지는 거래 장부. 한 줄이라도 바뀌면 verify()가 실패한다.
const { canonical, sha256 } = require('./crypto');
class Ledger {
  constructor() { this.rows = []; }
  append(type, data, at) {
    const prev = this.rows.length ? this.rows[this.rows.length - 1].hash : '0'.repeat(64);
    const row = { seq: this.rows.length + 1, at, type, data, prev };
    row.hash = sha256(canonical({ seq: row.seq, at, type, data, prev }));
    this.rows.push(row);
    return row;
  }
  head() { return this.rows.length ? this.rows[this.rows.length - 1].hash : null; }
  verify() {
    let prev = '0'.repeat(64);
    for (const r of this.rows) {
      if (r.prev !== prev) return { ok: false, seq: r.seq };
      if (sha256(canonical({ seq: r.seq, at: r.at, type: r.type, data: r.data, prev: r.prev })) !== r.hash) return { ok: false, seq: r.seq };
      prev = r.hash;
    }
    return { ok: true, records: this.rows.length };
  }
}
module.exports = { Ledger };
