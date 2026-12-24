'use strict';
// 구매자 AI·판매자 AI가 ATCP에 보낼 서명 메시지를 만든다.
const crypto = require('node:crypto');
const { newKeys, sign } = require('./crypto');
class Agent {
  constructor() { const k = newKeys(); this.publicKey = k.publicKey; this.privateKey = k.privateKey; this.id = null; }
  msg(type, fields, now) {
    const body = { type, from: this.id, nonce: crypto.randomBytes(8).toString('hex'), ts: now, ...fields };
    return { body, sig: sign(body, this.privateKey) };
  }
}
module.exports = { Agent };
