'use strict';
// Unit test with a controllable clock: 8 consecutive days -> 7-day bonus once; month boundary resets user limit.
const path=require('node:path'),fs=require('node:fs');process.env.FOSEJ_VAULT_PASSWORD='test-only-password-not-real';
const APP=require('node:path').resolve(process.argv[2]),DIR=process.argv[3];const {createStore}=require(path.join(APP,'community-store.cjs'));
let t=Date.parse('2026-11-01T01:00:00Z');const s=createStore(DIR,{clock:()=>new Date(t),mailTransportFactory:()=>({sendMail:async()=>({accepted:[]})})});
const key=fs.readFileSync(path.join(DIR,'최초관리자-설정키.txt'),'utf8').trim();const owner=s.setup({key,name:'관',email:'o@t.kr',password:'Owner-pass-1234'});
const u0=s.signup({name:'출석왕',email:'a@t.kr',password:'Member-pass-1234',consent:true});const u=s.getUser(u0.id),ow=s.getUser(owner.id);
let gained=0;for(let d=0;d<8;d++){const r=s.attend(u);gained+=r.amount;t+=86400000;}
console.log((gained===8*10+30?'PASS':'FAIL')+' 8일 연속 출석 = 80 + 보너스 30 → '+gained);
t+=2*86400000;const r2=s.attend(u);console.log((r2.amount===10?'PASS':'FAIL')+' 하루 쉬면 연속 초기화 → '+JSON.stringify(r2));
s.configureRedemption(ow,{monthlyBudget:100000,enabled:true,confirmFunded:true});
t=Date.parse('2026-11-30T05:00:00Z');const r1=s.requestRedemption(u,{amount:5000});s.requestRedemption(u,{amount:5000});let blocked=false;try{s.requestRedemption(u,{amount:5000});}catch{blocked=true;}
console.log((blocked?'PASS':'FAIL')+' 11월 한도 1만 FJ 소진 후 차단');
s.reviewRedemption(ow,{id:r1.id,action:'reject',note:'시험 반려'});
t=Date.parse('2026-11-30T16:00:00Z');let ok=false;try{s.requestRedemption(u,{amount:5000});ok=true;}catch(e){console.log(e.message);}
let ownerBlocked=false;try{s.requestRedemption(ow,{amount:5000});}catch(e){ownerBlocked=e.status===403;}console.log((ownerBlocked?'PASS':'FAIL')+' 최종 관리자 교환 차단');
console.log((ok?'PASS':'FAIL')+' 한국시간 12/1 01:00(UTC 11/30 16:00)에 새 한도로 신청 가능');
