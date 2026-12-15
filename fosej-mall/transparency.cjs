'use strict';
// Public aggregates deliberately omit member identifiers and visited products.
function transparency(db){
 const totals={signup:0,referral:0,visit:0,review:0,attendance:0,redeem:0,share:0,other:0},months=new Map();
 const month=date=>{const d=new Date(date);if(!Number.isFinite(d.getTime()))return '날짜 미확인';return new Date(d.getTime()+9*3600000).toISOString().slice(0,7);};
 const row=date=>{const key=month(date);if(!months.has(key))months.set(key,{month:key,revenue:0,signup:0,referral:0,visit:0,review:0,attendance:0,redeem:0,share:0,other:0});return months.get(key);};
 for(const r of db.revenues)if(r.status==='approved')row(r.approvedAt||r.date).revenue+=r.amount;
 for(const t of db.transfers){const kind=t.kind==='share'?'share':['attendance','attendance-bonus'].includes(t.kind)?'attendance':['redeem','redeem-refund'].includes(t.kind)?'redeem':t.kind==='review'?'review':t.kind==='visit'?'visit':t.title==='추천 가입 보너스'?'referral':(/^신규 가입 보너스/.test(t.title)||t.title==='최초 관리자 가입 보너스')?'signup':'other';totals[kind]+=t.amount;row(t.date)[kind]+=t.amount;}
 return {totals,months:[...months.values()].sort((a,b)=>b.month.localeCompare(a.month)),generatedAt:new Date().toISOString()};
}
module.exports={transparency};
