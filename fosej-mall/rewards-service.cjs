'use strict';
// Policy v4 (2026-11-05): daily attendance, FJ -> mobile gift card exchange within a monthly budget set by the final administrator.
const crypto=require('node:crypto');
const ATTEND=10,STREAK_DAYS=7,STREAK_BONUS=30;
const REDEEM_MIN=5000,REDEEM_UNIT=1000,REDEEM_USER_MONTHLY=10000,REDEEM_BUDGET_MAX=100000000;
const ITEMS={'mobile-giftcard':'모바일 상품권(이메일 발송)'};
function createRewards({getDB,transaction,member,owner,audit,clock,transfer,reserve,dayKey}){
 const fail=(m,s=400)=>{throw Object.assign(Error(m),{status:s});};
 const db=getDB;
 const today=()=>dayKey(clock()),month=()=>today().slice(0,7);
 const prevDay=d=>new Date(Date.parse(d+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const settings=()=>({enabled:false,monthlyBudget:0,...(db().redemptionSettings||{})});
 const rows=()=>db().redemptions||[];
 const live=r=>r.status==='requested'||r.status==='fulfilled';
 const monthUsed=()=>rows().filter(r=>live(r)&&r.month===month()).reduce((n,r)=>n+r.amount,0);
 const userMonth=id=>rows().filter(r=>live(r)&&r.month===month()&&r.userId===id).reduce((n,r)=>n+r.amount,0);
 const attendRows=id=>db().transfers.filter(t=>t.kind==='attendance'&&t.userId===id);
 function streak(id){const days=new Set(attendRows(id).map(t=>t.day));let d=today(),n=0;if(!days.has(d))d=prevDay(d);while(days.has(d)){n++;d=prevDay(d);}return n;}
 function view(user){const s=settings(),budgetLeft=Math.max(0,s.monthlyBudget-monthUsed());
  const out={attendance:null,redeem:{enabled:s.enabled,min:REDEEM_MIN,unit:REDEEM_UNIT,userMonthly:REDEEM_USER_MONTHLY,budgetLeft,month:month(),items:ITEMS},redemptions:undefined};
  if(user&&user.status==='active'){out.attendance={checkedToday:attendRows(user.id).some(t=>t.day===today()),streak:streak(user.id),amount:ATTEND,streakDays:STREAK_DAYS,streakBonus:STREAK_BONUS};out.redeem.myMonth=userMonth(user.id);out.redemptions=rows().filter(r=>r.userId===user.id).slice().reverse();}
  if(user?.role==='owner'&&user.status==='active'){out.redeem.monthlyBudget=s.monthlyBudget;out.redeem.monthUsed=monthUsed();out.adminRedemptions=rows().slice().reverse().map(r=>({...r,userName:db().users.find(u=>u.id===r.userId)?.name||'',userEmail:db().users.find(u=>u.id===r.userId)?.email||''}));}
  return out;}
 function attend(user){member(user);if(user.role==='owner')fail('최종 관리자 계정은 출석 보상 대상이 아닙니다.',403);return transaction(()=>{const day=today();if(attendRows(user.id).some(t=>t.day===day))return {amount:0,reason:'already'};
  if(reserve()<ATTEND+STREAK_BONUS)return {amount:0,reason:'reserve'};
  transfer(user,ATTEND,'출석 보상',day);Object.assign(db().transfers.at(-1),{kind:'attendance',day});let bonus=0;
  const s=streak(user.id);if(s>0&&s%STREAK_DAYS===0){transfer(user,STREAK_BONUS,'연속 출석 '+s+'일 보너스',day);Object.assign(db().transfers.at(-1),{kind:'attendance-bonus',day});bonus=STREAK_BONUS;}
  return {amount:ATTEND+bonus,streak:s};});}
 function request(user,input){member(user);if(user.role==='owner')fail('최종 관리자 계정은 상품권 교환을 신청할 수 없습니다.',403);const s=settings();if(!s.enabled)fail('이번 달 상품권 교환이 열려 있지 않습니다.');
  const item=String(input.item||'mobile-giftcard');if(!ITEMS[item])fail('교환 상품을 확인해 주세요.');
  const amount=Number(input.amount);if(!Number.isSafeInteger(amount)||amount<REDEEM_MIN||amount%REDEEM_UNIT)fail(`${REDEEM_MIN.toLocaleString('ko-KR')} FJ 이상, ${REDEEM_UNIT.toLocaleString('ko-KR')} FJ 단위로 신청해 주세요.`);
  return transaction(()=>{const u=db().users.find(x=>x.id===user.id);if(u.balance<amount)fail('보유 FJ가 부족합니다.');
   if(userMonth(u.id)+amount>REDEEM_USER_MONTHLY)fail(`한 달 교환 한도는 1인 ${REDEEM_USER_MONTHLY.toLocaleString('ko-KR')} FJ입니다.`);
   if(monthUsed()+amount>s.monthlyBudget)fail('이번 달 교환 예산이 모두 소진되었습니다. 다음 달에 다시 신청해 주세요.');
   if(rows().filter(r=>r.userId===u.id&&r.status==='requested').length>=3)fail('처리 대기 중인 신청이 많습니다. 처리 후 다시 신청해 주세요.');
   const r={id:crypto.randomUUID(),userId:u.id,amount,item,month:month(),status:'requested',requestedAt:clock().toISOString()};
   transfer(u,-amount,'상품권 교환 신청 · '+ITEMS[item],r.id);Object.assign(db().transfers.at(-1),{kind:'redeem'});
   (db().redemptions??=[]).push(r);audit(u,'상품권 교환 신청 '+amount+' FJ',r.id);return {id:r.id,amount};});}
 function review(user,input){owner(user);return transaction(()=>{const r=rows().find(x=>x.id===input.id);if(!r)fail('신청을 찾을 수 없습니다.',404);if(r.status!=='requested')fail('이미 처리된 신청입니다.',409);
  const note=String(input.note||'').trim();if(!note||note.length>300)fail('처리 메모(발송 내역 또는 반려 사유)를 300자 이내로 입력해 주세요.');
  if(input.action==='fulfill'){r.status='fulfilled';}else if(input.action==='reject'){const u=db().users.find(x=>x.id===r.userId);r.status='rejected';transfer(u,r.amount,'상품권 교환 반려 · FJ 반환',r.id);Object.assign(db().transfers.at(-1),{kind:'redeem-refund'});}else fail('처리 방식을 선택해 주세요.');
  r.processedAt=clock().toISOString();r.note=note;audit(user,'상품권 교환 '+(r.status==='fulfilled'?'발송 완료':'반려'),r.id);return {id:r.id,status:r.status};});}
 function configure(user,input){owner(user);const budget=Number(input.monthlyBudget);if(!Number.isSafeInteger(budget)||budget<0||budget>REDEEM_BUDGET_MAX)fail('월 교환 예산은 0원 이상 1억 원 이하의 정수로 입력해 주세요.');
  if(typeof input.enabled!=='boolean')fail('교환 열기 여부를 선택해 주세요.');
  if(input.enabled&&input.confirmFunded!==true)fail('실제 광고·제휴 수입으로 예산을 확보했는지 확인해 주세요.');
  return transaction(()=>{const used=monthUsed();if(budget<used)fail(`이번 달 이미 접수·발송된 교환이 ${used.toLocaleString('ko-KR')}원이라 그보다 낮게 설정할 수 없습니다.`,409);db().redemptionSettings={enabled:input.enabled,monthlyBudget:budget,updatedAt:clock().toISOString()};audit(user,'상품권 교환 설정: '+(input.enabled?'열기':'닫기')+' · 월 예산 '+budget+'원','redemption-settings');return settings();});}
 return {view,attend,request,review,configure};
}
module.exports={createRewards,ATTEND,STREAK_DAYS,STREAK_BONUS,REDEEM_MIN,REDEEM_USER_MONTHLY};
