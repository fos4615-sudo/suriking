'use strict';
// Password reset by e-mail link (2026-12-17).
// - The link holds a random one-time token; only its SHA-256 is kept, in memory (a server restart cancels pending links).
// - Valid 30 minutes, single use, the newest link replaces older ones, one mail per account per minute.
// - The answer is the same whether or not the e-mail is registered, and the mail is sent in the background,
//   so neither the message nor the response time reveals who is a member.
// - Mail goes out through the administrator's Gmail sender (the same setting as the daily ledger mail).
const crypto=require('node:crypto');
const TTL=30*60000,COOLDOWN=60000;
function createPasswordReset({getDB,transaction,clock,audit,hashPassword,normalizeEmail,transportFactory}){
 const fail=(m,s=400)=>{throw Object.assign(Error(m),{status:s});};
 const tokens=new Map(),lastSent=new Map();
 const sha=t=>crypto.createHash('sha256').update(t).digest('hex');
 const nowMs=()=>clock().getTime();
 const transport=s=>transportFactory?transportFactory(s):require('nodemailer').createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user:s.email,pass:s.password},connectionTimeout:15000,greetingTimeout:15000,socketTimeout:30000,disableFileAccess:true,disableUrlAccess:true,tls:{minVersion:'TLSv1.2'}});
 const mailReady=()=>{const m=getDB().witnessMail;return !!(m&&m.enabled&&m.email&&m.password);};
 const GENERIC={ok:true,message:'가입된 이메일이라면 비밀번호 재설정 링크를 보냈습니다. 메일함(스팸함 포함)을 확인하고 30분 안에 링크를 열어 주세요.'};
 function request(input,{linkBase}){
  const address=normalizeEmail(input.email);
  if(!mailReady())fail('메일 발송이 아직 설정되지 않아 비밀번호 찾기를 쓸 수 없습니다. 운영자에게 문의해 주세요.',503);
  let base;try{base=new URL(linkBase);}catch{fail('재설정 주소를 만들 수 없습니다.',500);}
  const user=getDB().users.find(u=>u.email===address&&u.status==='active');
  if(!user)return GENERIC;
  const t=nowMs();if(t-(lastSent.get(user.id)||0)<COOLDOWN)return GENERIC;
  for(const [k,v] of tokens)if(v.userId===user.id||v.expires<t)tokens.delete(k);
  const token=crypto.randomBytes(32).toString('base64url');tokens.set(sha(token),{userId:user.id,expires:t+TTL});lastSent.set(user.id,t);
  const link=base.origin+'/#reset/'+token;const m=getDB().witnessMail;
  const sent=Promise.resolve().then(()=>transport(m).sendMail({from:m.email,to:user.email,subject:'[FOSEJ] 비밀번호 재설정 안내',
   text:user.name+'님, FOSEJ Mall 비밀번호 재설정을 요청하셨습니다.\n\n아래 링크를 열어 새 비밀번호를 정해 주세요. 링크는 30분 동안 한 번만 쓸 수 있습니다.\n'+link+'\n\n직접 요청하지 않았다면 이 메일을 무시해 주세요. 비밀번호는 바뀌지 않습니다.\n이 링크를 다른 사람에게 보내지 마세요.'}))
   .then(()=>transaction(()=>audit({id:user.id},'비밀번호 재설정 메일 발송',user.id)))
   .catch(()=>{tokens.delete(sha(token));lastSent.delete(user.id);try{transaction(()=>audit({id:user.id},'비밀번호 재설정 메일 발송 실패',user.id));}catch{}});
  return Object.defineProperty({...GENERIC},'_sent',{value:sent,enumerable:false});
 }
 function confirm(input){
  const token=String(input.token||'');if(!/^[A-Za-z0-9_-]{43}$/.test(token))fail('재설정 링크가 올바르지 않습니다. 비밀번호 찾기를 다시 해 주세요.');
  const key=sha(token),rec=tokens.get(key);
  if(!rec||rec.expires<nowMs()){tokens.delete(key);fail('재설정 링크가 만료되었거나 이미 사용되었습니다. 비밀번호 찾기를 다시 해 주세요.');}
  const hashed=hashPassword(input.password);
  return transaction(()=>{const user=getDB().users.find(u=>u.id===rec.userId&&u.status==='active');if(!user){tokens.delete(key);fail('계정을 사용할 수 없습니다. 운영자에게 문의해 주세요.',403);}
   user.password=hashed;user.passwordChangedAt=clock().toISOString();tokens.delete(key);audit({id:user.id},'비밀번호 재설정 완료(메일 링크 확인)',user.id);return {ok:true,userId:user.id};});
 }
 // Offline reset for the operator's own computer (tools/reset-password.cjs). Never routed over HTTP.
 function offline(address,newPassword){const a=normalizeEmail(address);const hashed=hashPassword(newPassword);
  return transaction(()=>{const user=getDB().users.find(u=>u.email===a);if(!user)fail('그 이메일의 계정이 없습니다.',404);user.password=hashed;user.passwordChangedAt=clock().toISOString();audit({id:'local-console'},'비밀번호 재설정(운영 PC에서 직접)',user.id);return {ok:true,userId:user.id,role:user.role};});}
 return {request,confirm,offline,mailReady};
}
module.exports={createPasswordReset};
