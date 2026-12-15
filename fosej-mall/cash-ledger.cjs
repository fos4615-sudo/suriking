'use strict';
const crypto=require('node:crypto');
const fail=m=>{throw Object.assign(Error(m),{status:400});};
function calculate(entries,revenue,supply){
 const opening=entries.find(e=>e.kind==='opening');
 if(!opening)return {initialized:false,balance:null,revenueSinceOpening:0,funding:0,expenses:0,reserve:0,budget:0,benefits:0,benefitPerFJ:0};
 let balance=opening.amount,funding=0,expenses=0,reserve=0,budget=0;
 const reversed=new Set(entries.filter(e=>e.kind==='reversal').map(e=>e.reverses));
 for(const e of entries){if(reversed.has(e.id))continue;if(e.kind==='capital'){funding+=e.amount;balance+=e.amount;}if(e.kind==='expense'){expenses+=e.amount;balance-=e.amount;}if(e.kind==='allocation'){reserve=e.reserve;budget=e.budget;}}
 const income=revenue-opening.revenueBaseline;balance+=income;
 const available=balance-reserve-budget;
 // Capital funds operations, but never increases the advertising-funded benefits pool.
 const benefits=Math.max(0,Math.min(available,opening.eligibleRevenue+income-expenses-reserve-budget));
 for(const value of [balance,funding,expenses,available,benefits])if(!Number.isSafeInteger(value))fail('금액 계산 한도를 초과했습니다.');
 return {initialized:true,balance,revenueSinceOpening:income,funding,expenses,reserve,budget,available,benefits,benefitPerFJ:benefits/supply,openingDate:opening.date,deficit:available<0};
}
function createCash({getDB,transaction,owner,audit,clock,supply}){
 const revenue=()=>getDB().revenues.filter(r=>r.status==='approved').reduce((n,r)=>n+r.amount,0);
 const amount=v=>{if(!Number.isSafeInteger(v)||v<0||v>1e12)fail('금액은 0원 이상 1조 원 이하의 정수로 입력해 주세요.');return v;};
 const str=(v,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail('내용과 글자 수를 확인해 주세요.');return v.trim();};
 return {
 view(user){const entries=getDB().cashEntries||[];return {...calculate(entries,revenue(),supply),entries:entries.map(e=>{const {reference,memo,requestId,actorId,...publicEntry}=e;return user?.role==='owner'&&user.status==='active'?e:publicEntry;})};},
 add(user,input){owner(user);if(input.confirm!==true)fail('실제 잔액·증빙 또는 배분 결정을 확인해 주세요.');return transaction(()=>{
 const db=getDB();db.cashEntries??=[];const rows=db.cashEntries;
 const requestId=str(input.requestId,100),existing=rows.find(e=>e.requestId===requestId);if(existing)return {id:existing.id,duplicate:true};
 const kind=input.kind;if(!['opening','capital','expense','allocation','reversal'].includes(kind))fail('장부 유형을 확인해 주세요.');
 const before=calculate(rows,revenue(),supply);
 if(kind==='opening'&&before.initialized)fail('최초 잔액은 이미 등록되어 있습니다.');
 if(kind!=='opening'&&!before.initialized)fail('최초 현금 잔액을 먼저 확인해 주세요.');
 const row={id:crypto.randomUUID(),requestId,kind,label:str(input.label,100),reference:str(input.reference,200),memo:String(input.memo||'').slice(0,1000),actorId:user.id,date:clock().toISOString()};
 if(rows.some(e=>e.reference===row.reference))fail('이미 등록된 증빙·결정 번호입니다.');
 if(kind==='opening'){row.amount=amount(input.amount);row.eligibleRevenue=amount(input.eligibleRevenue||0);if(row.eligibleRevenue>Math.min(row.amount,Math.max(0,revenue())))fail('회원 혜택 대상 광고 잔액은 실제 잔액과 확정 광고 수입 이하여야 합니다.');row.revenueBaseline=revenue();}
 if(kind==='capital'||kind==='expense'){row.amount=amount(input.amount);if(!row.amount)fail('금액은 1원 이상이어야 합니다.');}
 if(kind==='allocation'){row.reserve=amount(input.reserve);row.budget=amount(input.budget);}
 if(kind==='reversal'){const target=rows.find(e=>e.id===input.reverses);if(!target||!['capital','expense'].includes(target.kind)||rows.some(e=>e.reverses===target.id))fail('취소할 수 없는 내역입니다.');row.reverses=target.id;row.amount=target.amount;}
 const after=calculate([...rows,row],revenue(),supply);if(after.balance<0||after.available<0)fail('현금 잔액 또는 미배분 잔액이 부족합니다. 먼저 운영비·예비금 배분을 조정해 주세요.');
 rows.push(row);audit(user,'현금 장부 기록: '+kind,row.id);return {id:row.id};
 });}
 };
}
module.exports={createCash,calculate};
