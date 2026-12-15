'use strict';
// Policy v1.0 ch.3 + v4.1/v5: monthly revenue share by usage score (not by holdings).
const crypto=require('node:crypto');
const SHARE_RATE=0.5,PERSON_CAP=0.01; // v5: 50%
const SCORE={visit:1,review:5,witness:10};
function createShare({getDB,transaction,owner,audit,clock,transfer,reserve,dayKey}){
 const fail=(m,s=400)=>{throw Object.assign(Error(m),{status:s});};const db=getDB;
 const kstMonth=iso=>dayKey(new Date(iso)).slice(0,7);
 function scores(month){const s=new Map(),add=(id,n)=>s.set(id,(s.get(id)||0)+n);
  for(const t of db().transfers){if(kstMonth(t.date)!==month)continue;if(t.kind==='visit')add(t.userId,SCORE.visit);else if(t.kind==='review')add(t.userId,SCORE.review);}
  for(const j of db().witnessJobs||[])if(j.acknowledgedAt&&kstMonth(j.acknowledgedAt)===month)add(j.userId,SCORE.witness);
  for(const u of db().users)if(u.role==='owner'||u.status!=='active')s.delete(u.id);return s;}
 function preview(month){if(!/^\d{4}-\d{2}$/.test(String(month)))fail('월을 YYYY-MM 형식으로 입력해 주세요.');
  const revenue=db().revenues.filter(r=>r.status==='approved'&&kstMonth(r.approvedAt||r.date)===month).reduce((n,r)=>n+r.amount,0);
  const pool=Math.max(0,Math.floor(revenue*SHARE_RATE)),sc=scores(month),total=[...sc.values()].reduce((a,b)=>a+b,0),cap=Math.floor(pool*PERSON_CAP);
  const payouts=total?[...sc.entries()].map(([userId,score])=>({userId,score,amount:Math.min(cap,Math.floor(pool*score/total))})).filter(p=>p.amount>0):[];
  return {month,revenue,rate:SHARE_RATE,pool,totalScore:total,cap,payouts,paid:payouts.reduce((n,p)=>n+p.amount,0),done:(db().revenueShares||[]).some(x=>x.month===month)};}
 function run(user,input){owner(user);const month=String(input.month||'');const cur=dayKey(clock()).slice(0,7);if(!(month<cur))fail('끝난 달만 환원할 수 있습니다.');
  if(input.confirm!==true)fail('환원 내역을 확인해 주세요.');
  return transaction(()=>{const p=preview(month);if(p.done)fail('이미 환원한 달입니다.',409);if(reserve()<p.paid)fail('준비금이 부족합니다.');
   for(const x of p.payouts){const u=db().users.find(u=>u.id===x.userId);transfer(u,x.amount,'수익 환원 · '+month+' 이용 실적',month);Object.assign(db().transfers.at(-1),{kind:'share'});}
   (db().revenueShares??=[]).push({id:crypto.randomUUID(),month,revenue:p.revenue,rate:p.rate,pool:p.pool,totalScore:p.totalScore,cap:p.cap,members:p.payouts.length,paid:p.paid,date:clock().toISOString()});
   audit(user,'수익 환원 실행 '+month+' · '+p.paid+' FJ',month);return {month,members:p.payouts.length,paid:p.paid};});}
 function view(user){const isOwner=user?.role==='owner'&&user.status==='active';const shares=(db().revenueShares||[]).slice().reverse();
  const ownerHoldings=db().users.filter(u=>u.role==='owner').reduce((n,u)=>n+u.balance,0);
  const out={shares,ownerHoldings,scoreRule:SCORE,rate:SHARE_RATE,personCap:PERSON_CAP};
  if(user&&user.status==='active'){const m=dayKey(clock()).slice(0,7);out.myScore=scores(m).get(user.id)||0;}
  if(isOwner){const prev=new Date(Date.parse(dayKey(clock()).slice(0,7)+'-01T00:00:00Z')-86400000).toISOString().slice(0,7);out.preview=preview(prev);}
  return out;}
 return {preview,run,view};
}
module.exports={createShare,SCORE,SHARE_RATE};
