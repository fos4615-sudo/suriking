'use strict';
// 서명·해시 도구. Node 기본 crypto만 사용(외부 패키지 없음).
const crypto = require('node:crypto');
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
function newKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ type: 'spki', format: 'pem' }), privateKey };
}
function sign(body, privateKey) {
  return crypto.sign(null, Buffer.from(canonical(body)), privateKey).toString('base64');
}
function verify(body, sig, publicKeyPem) {
  try { return crypto.verify(null, Buffer.from(canonical(body)), publicKeyPem, Buffer.from(sig, 'base64')); }
  catch { return false; }
}
module.exports = { canonical, sha256, newKeys, sign, verify };
