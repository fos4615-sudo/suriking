'use strict';
// Round-1 GPT QA findings: R1-02 self-product review, R1-03 budget below used, R1-04 owner attendance.
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');process.env.FOSEJ_VAULT_PASSWORD='test-only-password-not-real';
const APP=path.resolve(process.argv[2]),DIR=process.argv[3];const {createStore}=require(path.join(APP,'community-store.cjs'));
(async()=>{const s=createStore(DIR,{mailTransportFactory:()=>({sendMail:async()=>({accepted:[]})})});
const log=[];const ok=(l,c,d='')=>log.push((c?'PASS ':'FAIL ')+l+(c?'':' :: '+d));const throws=fn=>{try{fn();return null;}catch(e){return e;}};
const key=fs.readFileSync(path.join(DIR,'최초관리자-설정키.txt'),'utf8').trim();const o=s.setup({key,name:'관리자',email:'o@t.kr',password:'Owner-pass-1234'});const ow=s.getUser(o.id);
const a=s.getUser(s.signup({name:'회원A',email:'a@t.kr',password:'Member-pass-1234',consent:true}).id);
const b=s.getUser(s.signup({name:'회원B',email:'b@t.kr',password:'Member-pass-1234',consent:true}).id);
// R1-02
const pid=(await s.submitProduct(a,{name:'A의 상품',category:'생활',description:'설명',url:'https://www.11st.co.kr/products/9001',images:[]})).id;
{const pp=s.read(ow).products.find(p=>p.id===pid);await s.reviewProduct(ow,{id:pid,revision:pp.revision,approve:true,note:'확인'});}
const prod=s.read(ow).products.find(p=>p.id===pid);
if(prod.status!=='approved'){const fn=Object.keys(s).filter(k=>/approve|review/i.test(k));ok('상품 승인 경로 확인',false,fn.join(','));}
const before=s.getUser(a.id).balance;let e=throws(()=>s.addProductReview(a,{productId:pid,rating:5,text:'최고',requestId:crypto.randomUUID()}));
ok('R1-02 본인 상품 상품평 거부(403)',e&&e.status===403,e?.message);ok('R1-02 보상 없음',s.getUser(a.id).balance===before);
const r=s.addProductReview(b,{productId:pid,rating:4,text:'좋아요',requestId:crypto.randomUUID()});ok('다른 회원 상품평은 정상',!!r.id&&r.reward>0,JSON.stringify(r));
// R1-04
e=throws(()=>s.attend(ow));ok('R1-04 관리자 출석 보상 거부(403)',e&&e.status===403,e?.message);
const at=s.attend(b);ok('회원 출석은 정상 10 FJ',at.amount===10,JSON.stringify(at));
// R1-03
s.configureRedemption(ow,{monthlyBudget:20000,enabled:true,confirmFunded:true});
const bb=s.getUser(b.id);if(bb.balance<5000){}
const req=s.requestRedemption(s.getUser(b.id),{amount:5000});ok('교환 신청 5,000',req.amount===5000);
e=throws(()=>s.configureRedemption(ow,{monthlyBudget:1,enabled:true,confirmFunded:true}));ok('R1-03 사용액보다 낮은 예산 거부(409)',e&&e.status===409,e?.message);
const cfg=s.configureRedemption(ow,{monthlyBudget:5000,enabled:true,confirmFunded:true});ok('사용액과 같은 예산은 허용',cfg.monthlyBudget===5000);
e=throws(()=>s.configureRedemption(ow,{monthlyBudget:0,enabled:false}));ok('교환 닫으며 0으로 낮추는 것도 거부',e&&e.status===409,e?.message);
s.verify();ok('장부 서명 검증 정상',true);
console.log(log.join('\n'));console.log('PASS '+log.filter(l=>l.startsWith('PASS')).length+' / FAIL '+log.filter(l=>l.startsWith('FAIL')).length);
})().catch(e=>{console.error(e);process.exit(1);});
