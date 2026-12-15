'use strict';
const fs=require('node:fs'),path=require('node:path'),c=require('node:crypto'),{spawnSync}=require('node:child_process');
const hash=x=>c.createHash('sha256').update(x).digest('hex');
const canonical=x=>JSON.stringify(x);
function locked(){return Object.assign(Error('장부 무결성 확인에 실패했습니다. 거래를 중단했습니다. 관리자 복구 점검이 필요합니다.'),{status:503});}
const dpapi=require('./portable-key.cjs');
function atomic(file,bytes){const temp=file+'.tmp';const fd=fs.openSync(temp,'w',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}for(let attempt=0;;attempt++){try{fs.renameSync(temp,file);break;}catch(error){if(!['EBUSY','EPERM'].includes(error.code)||attempt>=6)throw error;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50*(attempt+1));}}}
function openLedger(directory,initial){
 const file=path.join(directory,'community.json'),keyFile=path.join(directory,'ledger-key.dpapi');
 const exists=fs.existsSync(file),raw=exists?fs.readFileSync(file):null;
 let parsed=raw?JSON.parse(raw):null;
 if(parsed?.format==='FOSEJ-VAULT-1'&&!fs.existsSync(keyFile))throw locked();
 if(!fs.existsSync(keyFile)){
  const pair=c.generateKeyPairSync('ed25519');const keys={key:c.randomBytes(32).toString('base64'),privateKey:pair.privateKey.export({type:'pkcs8',format:'pem'}),publicKey:pair.publicKey.export({type:'spki',format:'pem'})};
  fs.writeFileSync(keyFile,dpapi(Buffer.from(canonical(keys))),{flag:'wx',mode:0o600});
 }
 const keys=JSON.parse(dpapi(fs.readFileSync(keyFile),true));const key=Buffer.from(keys.key,'base64');
 function encrypt(value){const iv=c.randomBytes(12),cipher=c.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from('FOSEJ-VAULT-1'));const body=Buffer.concat([cipher.update(canonical(value),'utf8'),cipher.final()]);return Buffer.from(canonical({format:'FOSEJ-VAULT-1',iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),body:body.toString('base64')}));}
 function decrypt(value){try{if(value.format!=='FOSEJ-VAULT-1')throw locked();const dec=c.createDecipheriv('aes-256-gcm',key,Buffer.from(value.iv,'base64'));dec.setAAD(Buffer.from('FOSEJ-VAULT-1'));dec.setAuthTag(Buffer.from(value.tag,'base64'));return JSON.parse(Buffer.concat([dec.update(Buffer.from(value.body,'base64')),dec.final()]));}catch{throw locked();}}
 const record=(db,previous,sequence)=>{const header={sequence,previous,stateHash:hash(canonical(db)),time:new Date().toISOString()};const digest=hash(canonical(header));return {...header,hash:digest,signature:c.sign(null,Buffer.from(digest,'hex'),keys.privateKey).toString('base64')};};
 function validate(v){try{if(!v.chain.length)throw locked();let previous='0'.repeat(64);for(let i=0;i<v.chain.length;i++){const r=v.chain[i],h={sequence:r.sequence,previous:r.previous,stateHash:r.stateHash,time:r.time};if(r.sequence!==i+1||r.previous!==previous||hash(canonical(h))!==r.hash||!c.verify(null,Buffer.from(r.hash,'hex'),keys.publicKey,Buffer.from(r.signature,'base64')))throw locked();previous=r.hash;}if(v.chain.at(-1).stateHash!==hash(canonical(v.db)))throw locked();return true;}catch{throw locked();}}
 let vault;if(parsed?.format==='FOSEJ-VAULT-1'){vault=decrypt(parsed);validate(vault);}else{
  if(fs.existsSync(file+'.encrypted-baseline'))throw locked(); // Never silently migrate an overwritten vault.
  const db=parsed||initial;vault={db,chain:[record(db,'0'.repeat(64),1)]};validate(vault);
  const encrypted=encrypt(vault);atomic(file+'.encrypted-baseline',encrypted);atomic(file,encrypted);
 }
 let expected=hash(fs.readFileSync(file));
 function check(){try{if(hash(fs.readFileSync(file))!==expected)throw locked();return true;}catch{throw locked();}}
 let authorizedReturn=null;
 function returnOwnerToReserve(userId,target,reason){
  check();const db=structuredClone(vault.db),u=db.users.find(u=>u.id===userId);
  if(!u||u.role!=='owner'||!Number.isSafeInteger(target)||target<0||target>u.balance||typeof reason!=='string'||!reason.trim())throw Error('최종 관리자 준비금 반환 조건이 올바르지 않습니다.');
  const before=u.balance,amount=target-before;if(!amount)return {before,after:target,returned:0};
  const date=new Date().toISOString(),transferId=c.randomUUID();u.balance=target;
  db.transfers.push({id:transferId,userId,amount,kind:'reserve-return',title:'최종 관리자 보유량 조정 · 준비금 반환',relatedId:'owner-reserve-return',date});
  db.audit.push({id:c.randomUUID(),actorId:userId,action:reason,target:userId,beforeBalance:before,afterBalance:target,amount,transferId,date});
  authorizedReturn={id:transferId,userId,amount};try{save(db);}finally{authorizedReturn=null;}
  return {before,after:target,returned:-amount,transferId};
 }
 function save(db){check();if(canonical(db)===canonical(vault.db))return;
  for(const field of ['transfers','audit','dailyCloses','dailyEvidence','cashEntries','boardPosts','boardEvents','productReviews','productReviewRemovals','storyDecisions','revenueShares']){const old=vault.db[field]||[],next=db[field]||[];if(next.length<old.length||canonical(next.slice(0,old.length))!==canonical(old))throw locked();}
  for(let i=0;i<(vault.db.witnessJobs||[]).length;i++){const old=vault.db.witnessJobs[i],next=db.witnessJobs?.[i];if(!next||['id','day','userId'].some(k=>old[k]!==next[k])||(old.acknowledgedAt&&old.acknowledgedAt!==next.acknowledgedAt))throw locked();const allowed={queued:['queued','sending','skipped'],sending:['sending','accepted','unknown'],accepted:['accepted'],unknown:['unknown'],skipped:['skipped']};if(!allowed[old.status]?.includes(next.status))throw locked();}
  for(let i=0;i<vault.db.revenues.length;i++){const old=vault.db.revenues[i],next=db.revenues[i];if(!next||old.id!==next.id)throw locked();if(old.status!=='pending'&&canonical(old)!==canonical(next))throw locked();if(old.status==='pending'&&['id','amount','label','reference','ownerId','date'].some(k=>old[k]!==next[k]))throw locked();}
  // Policy v4 gift card exchange: a deduction is valid only for a newly created exchange request with the same member and amount.
  const oldRedemptions=vault.db.redemptions||[],nextRedemptions=db.redemptions||[];if(nextRedemptions.length<oldRedemptions.length)throw locked();
  const newTransfers=db.transfers.slice(vault.db.transfers.length);
  for(let i=0;i<oldRedemptions.length;i++){const o=oldRedemptions[i],n=nextRedemptions[i];if(!n||['id','userId','amount','item','month','requestedAt'].some(k=>o[k]!==n[k]))throw locked();if(o.status!=='requested'&&canonical(o)!==canonical(n))throw locked();if(!['requested','fulfilled','rejected'].includes(n.status))throw locked();
   if(o.status==='requested'&&n.status==='rejected'&&newTransfers.filter(t=>t.kind==='redeem-refund'&&t.relatedId===n.id&&t.userId===n.userId&&t.amount===n.amount).length!==1)throw locked();}
  const freshRedemptions=nextRedemptions.slice(oldRedemptions.length),usedRedemptions=new Set();
  for(const r of freshRedemptions){if(r.status!=='requested'||!Number.isSafeInteger(r.amount)||r.amount<=0||newTransfers.filter(t=>t.kind==='redeem'&&t.relatedId===r.id&&t.userId===r.userId&&t.amount===-r.amount).length!==1)throw locked();}
  for(const t of newTransfers)if(t.kind==='redeem-refund'&&!nextRedemptions.some(r=>r.id===t.relatedId&&r.userId===t.userId&&r.amount===t.amount&&r.status==='rejected'))throw locked();
  const before=new Map(vault.db.users.map(u=>[u.id,u.balance]));const delta=new Map();for(const t of newTransfers){const redeemOk=t.kind==='redeem'&&!usedRedemptions.has(t.relatedId)&&freshRedemptions.some(r=>r.id===t.relatedId&&r.userId===t.userId&&r.amount===-t.amount);if(redeemOk)usedRedemptions.add(t.relatedId);const permitted=redeemOk||authorizedReturn&&t.id===authorizedReturn.id&&t.userId===authorizedReturn.userId&&t.amount===authorizedReturn.amount&&t.kind==='reserve-return';if(!Number.isSafeInteger(t.amount)||(t.amount<=0&&!permitted))throw locked();delta.set(t.userId,(delta.get(t.userId)||0)+t.amount);}
  let total=0;for(const u of db.users){if(!Number.isSafeInteger(u.balance)||u.balance<0||u.balance!==(before.get(u.id)||0)+(delta.get(u.id)||0))throw locked();before.delete(u.id);delta.delete(u.id);total+=u.balance;}
  if(before.size||delta.size||!Number.isSafeInteger(total)||total>100000000000)throw locked();
  // Prior records were verified at load; check() ensures the stored chain has not changed.
  const next={db:structuredClone(db),chain:[...vault.chain,record(db,vault.chain.at(-1).hash,vault.chain.length+1)]};
  const bytes=encrypt(next);atomic(file+'.previous',fs.readFileSync(file));atomic(file,bytes);vault=next;expected=hash(bytes);
 }
 return {db:structuredClone(vault.db),save,check,returnOwnerToReserve,sealDaily(payload){check();const digest=hash('FOSEJ-DAILY-1\n'+canonical(payload));return {format:'FOSEJ-DAILY-1',payload,hash:digest,publicKey:keys.publicKey,signature:c.sign(null,Buffer.from(digest,'hex'),keys.privateKey).toString('base64')};},proof(){check();validate(vault);return {version:1,verified:true,encryption:'AES-256-GCM',keyProtection:'Password protected portable key',signatureAlgorithm:'Ed25519',hashAlgorithm:'SHA-256',publicKey:keys.publicKey,keyFingerprint:hash(keys.publicKey),baselineAt:vault.chain[0].time,head:vault.chain.at(-1),records:vault.chain.length,checkedAt:new Date().toISOString()};},exportProof(){return {...this.proof(),chain:vault.chain};}};
}
module.exports={openLedger,dpapi,atomic};
