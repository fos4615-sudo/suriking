'use strict';
const c=require('node:crypto');
const {dayKey}=require('./visit-rewards.cjs');
const hash=x=>c.createHash('sha256').update(x).digest('hex');
const nextDay=d=>new Date(Date.parse(d+'T00:00:00Z')+86400000).toISOString().slice(0,10);
function selectMembers(users,end,random=c.randomInt){const unique=new Map();for(const u of users)if(u.status==='active'&&u.witnessConsent===true&&u.witnessSince<end&&u.created<end&&!unique.has(u.email.toLowerCase()))unique.set(u.email.toLowerCase(),u);const pool=[...unique.values()];const eligible=pool.length;for(let i=pool.length-1;i>0;i--){const j=random(i+1);[pool[i],pool[j]]=[pool[j],pool[i]];}return {eligible,selected:pool.slice(0,10)};}
function merkle(leaves){if(!leaves.length)return hash('FOSEJ-EMPTY');let layer=leaves;while(layer.length>1){const next=[];for(let i=0;i<layer.length;i+=2)next.push(hash(layer[i]+(layer[i+1]||layer[i])));layer=next;}return layer[0];}
function makeClose(db,day,now,source,seal){
 const end=nextDay(day)+'T00:00:00+09:00',boundary=new Date(end).toISOString(),start=new Date(day+'T00:00:00+09:00').toISOString();
 const inside=d=>d>=start&&d<boundary;
 const transfers=db.transfers.filter(t=>inside(t.date)),revenues=db.revenues.filter(r=>r.status==='approved'&&inside(r.approvedAt||r.date));
 const salt=c.randomBytes(32).toString('hex'),leaves=[...transfers.map(t=>hash(salt+'T'+JSON.stringify(t))),...revenues.map(r=>hash(salt+'R'+JSON.stringify(r)))];
 const {eligible,selected}=selectMembers(db.users,boundary);
 const memberTokens=db.users.reduce((n,u)=>n+u.balance,0)-db.transfers.filter(t=>t.date>=boundary).reduce((n,t)=>n+t.amount,0);
 const totalRevenue=db.revenues.filter(r=>r.status==='approved'&&(r.approvedAt||r.date)<boundary).reduce((n,r)=>n+r.amount,0);
 const payload={version:1,day,timezone:'Asia/Seoul',periodStart:start,periodEnd:boundary,createdAt:now.toISOString(),delayed:now.getTime()-Date.parse(boundary)>60000,previousHash:db.dailyCloses.at(-1)?.hash||'0'.repeat(64),transferCount:transfers.length,distributedFJ:transfers.reduce((n,t)=>n+t.amount,0),revenueEntryCount:revenues.length,netRevenueKRW:revenues.reduce((n,r)=>n+r.amount,0),totalRevenueKRW:totalRevenue,totalSupplyFJ:100000000000,memberTokensFJ:memberTokens,reserveFJ:100000000000-memberTokens,transactionRoot:merkle(leaves),sourceLedgerHead:source.head.hash,eligibleCount:eligible,selectedCount:selected.length};
 const proof=seal(payload);return {proof,privateEvidence:{day,salt,leaves},jobs:selected.map(u=>({id:c.randomUUID(),day,userId:u.id,status:'queued',attempts:0,acknowledgedAt:null}))};
}
function verifyDaily(proof,previous){if(proof.format!=='FOSEJ-DAILY-1'||hash('FOSEJ-DAILY-1\n'+JSON.stringify(proof.payload))!==proof.hash||!c.verify(null,Buffer.from(proof.hash,'hex'),proof.publicKey,Buffer.from(proof.signature,'base64')))throw Error('Invalid daily proof');if(previous&&(previous.publicKey!==proof.publicKey||proof.payload.previousHash!==previous.hash||proof.payload.day!==nextDay(previous.payload.day)))throw Error('Daily chain mismatch');return true;}
module.exports={dayKey,nextDay,makeClose,selectMembers,verifyDaily,merkle};
