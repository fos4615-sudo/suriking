'use strict';
const c=require('node:crypto');
module.exports=function(bytes,reverse=false){
const pass=process.env.FOSEJ_VAULT_PASSWORD;if(!pass)throw Error('장부 이동 비밀번호를 입력해 주세요.');
if(reverse){try{const v=JSON.parse(bytes);if(v.format!=='FOSEJ-PORTABLE-KEY-1')throw Error();const key=c.scryptSync(pass,Buffer.from(v.salt,'base64'),32,{N:32768,maxmem:134217728}),d=c.createDecipheriv('aes-256-gcm',key,Buffer.from(v.iv,'base64'));d.setAAD(Buffer.from(v.format));d.setAuthTag(Buffer.from(v.tag,'base64'));return Buffer.concat([d.update(Buffer.from(v.body,'base64')),d.final()]);}catch{throw Error('이동 비밀번호가 틀리거나 보호키가 손상되었습니다.');}}
const salt=c.randomBytes(16),iv=c.randomBytes(12),key=c.scryptSync(pass,salt,32,{N:32768,maxmem:134217728}),e=c.createCipheriv('aes-256-gcm',key,iv);e.setAAD(Buffer.from('FOSEJ-PORTABLE-KEY-1'));const body=Buffer.concat([e.update(bytes),e.final()]);return Buffer.from(JSON.stringify({format:'FOSEJ-PORTABLE-KEY-1',salt:salt.toString('base64'),iv:iv.toString('base64'),tag:e.getAuthTag().toString('base64'),body:body.toString('base64')}));};
