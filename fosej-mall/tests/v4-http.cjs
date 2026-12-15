'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const DIR=process.argv[2],PORT=Number(process.argv[3]);const base='http://127.0.0.1:'+PORT;const log=[],issues=[];
class C{constructor(){this.cookie='';}async call(m,p,b){const r=await fetch(base+p,{method:m,redirect:'manual',headers:{'Content-Type':'application/json',Origin:base,Cookie:this.cookie},body:b?JSON.stringify(b):undefined});const sc=r.headers.get('set-cookie');if(sc&&sc.startsWith('fosej_session='))this.cookie=sc.split(';')[0];const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return {status:r.status,body:j};}async st(){return (await this.call('GET','/api/state')).body;}async bal(){return (await this.st()).me.balance;}}
const check=(l,c,d='')=>{log.push(`${c?'PASS':'FAIL'} ${l}${c?'':' :: '+d}`);if(!c)issues.push(l+' '+d);};
const pw='Member-pass-1234';
(async()=>{
 const o=new C();const key=fs.readFileSync(path.join(DIR,'최초관리자-설정키.txt'),'utf8').trim();await o.call('POST','/api/setup',{key,name:'관리자',email:'o@t.kr',password:'Owner-pass-1234'});
 const members=[];
 for(let i=1;i<=10;i++){const m=new C();const r=await m.call('POST','/api/signup',{name:'회원'+i,email:`m${i}@t.kr`,password:pw,consent:true,referrerId:members[0]?.id||''});m.id=r.body.id;members.push(m);
  const b0=await m.bal();let a=await m.call('POST','/api/attendance',{});check(`R${i} 출석 10 FJ`,a.status===200&&a.body.amount===10&&(await m.bal())===b0+10,JSON.stringify(a.body));
  a=await m.call('POST','/api/attendance',{});check(`R${i} 같은 날 중복 출석 0 FJ`,a.body.amount===0&&a.body.reason==='already',JSON.stringify(a.body));}
 const m1=members[0];
 let r=await m1.call('POST','/api/redemptions',{amount:5000});check('교환 닫힌 상태 신청 거부',r.status===400,r.status+JSON.stringify(r.body));
 r=await o.call('POST','/api/redemptions/settings',{monthlyBudget:20000,enabled:true});check('예산 확보 확인 없이 열기 거부',r.status===400,r.status);
 r=await m1.call('POST','/api/redemptions/settings',{monthlyBudget:20000,enabled:true,confirmFunded:true});check('일반 회원 설정 변경 거부',r.status===403,r.status);
 r=await o.call('POST','/api/redemptions/settings',{monthlyBudget:20000,enabled:true,confirmFunded:true});check('관리자 교환 열기(월 2만원)',r.status===200,JSON.stringify(r.body));
 r=await m1.call('POST','/api/redemptions',{amount:4000});check('5,000 FJ 미만 거부',r.status===400,r.status);
 r=await m1.call('POST','/api/redemptions',{amount:5500});check('1,000 FJ 단위 아님 거부',r.status===400,r.status);
 let b=await m1.bal();r=await m1.call('POST','/api/redemptions',{amount:5000});const id1=r.body.id;check('5,000 FJ 교환 신청·즉시 차감',r.status===200&&(await m1.bal())===b-5000,JSON.stringify(r.body));
 r=await m1.call('POST','/api/redemptions',{amount:6000});check('1인 월 1만 FJ 초과 거부',r.status===400,r.status+JSON.stringify(r.body));
 r=await m1.call('POST','/api/redemptions',{amount:5000});check('1인 월 한도 안 두 번째 신청',r.status===200,JSON.stringify(r.body));const id2=r.body.id;
 const m2=members[1];r=await m2.call('POST','/api/redemptions',{amount:10000});check('다른 회원 1만 FJ 신청 (예산 2만 소진)',r.status===200,JSON.stringify(r.body));
 const m3=members[2];r=await m3.call('POST','/api/redemptions',{amount:5000});check('월 예산 소진 후 거부',r.status===400,r.status+JSON.stringify(r.body));
 const poor=new C();await poor.call('POST','/api/signup',{name:'가난',email:'poor@t.kr',password:pw,consent:true});
 r=await m1.call('POST','/api/redemptions/review',{id:id1,action:'fulfill',note:'x'});check('회원이 발송 처리 시도 거부',r.status===403,r.status);
 r=await o.call('POST','/api/redemptions/review',{id:id1,action:'fulfill',note:''});check('메모 없는 처리 거부',r.status===400,r.status);
 r=await o.call('POST','/api/redemptions/review',{id:id1,action:'fulfill',note:'편의점 5천원권 이메일 발송'});check('관리자 발송 완료 처리',r.status===200&&r.body.status==='fulfilled',JSON.stringify(r.body));
 b=await m1.bal();r=await o.call('POST','/api/redemptions/review',{id:id2,action:'reject',note:'시험 반려'});check('반려 시 FJ 반환',r.status===200&&(await m1.bal())===b+5000,JSON.stringify(r.body));
 r=await o.call('POST','/api/redemptions/review',{id:id2,action:'fulfill',note:'재처리'});check('처리된 신청 재처리 거부',r.status===409,r.status);
 r=await m3.call('POST','/api/redemptions',{amount:5000});check('반려로 예산 5천 원 회복 후 신청 가능',r.status===200,r.status+JSON.stringify(r.body));
 const anon=new C();const pub=await anon.st();check('비로그인에 교환·출석 개인 내역 비공개',!pub.transfers.some(t=>['redeem','attendance'].includes(t.kind)),'');
 check('투명성 집계에 출석·교환 표시',pub.transparency.totals.attendance===100&&pub.transparency.totals.redeem===-20000,JSON.stringify(pub.transparency.totals));
 const os=await o.st();check('관리자 화면 신청 목록 4건',os.rewards.adminRedemptions.length===4,os.rewards.adminRedemptions.length);
 r=await anon.call('GET','/api/ledger-proof');check('장부 서명 검증 정상',r.status===200,r.status);
 console.log(log.join('\n'));console.log('PASS '+log.filter(l=>l.startsWith('PASS')).length+' / FAIL '+issues.length);console.log('ISSUES',JSON.stringify(issues));
})().catch(e=>{console.error('CRASH',e);process.exit(1);});
