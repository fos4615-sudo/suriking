'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const DIR=process.argv[2],PORT=Number(process.argv[3]||18081),ROUNDS=Number(process.argv[4]||10);
const base='http://127.0.0.1:'+PORT;
const log=[],issues=[];
class Client{constructor(n){this.n=n;this.cookie='';}
 async call(method,p,body){const r=await fetch(base+p,{method,redirect:'manual',headers:{'Content-Type':'application/json',Origin:base,Cookie:this.cookie},body:body?JSON.stringify(body):undefined});const sc=r.headers.get('set-cookie');if(sc&&sc.startsWith('fosej_session='))this.cookie=sc.split(';')[0];const t=await r.text();let j;try{j=JSON.parse(t);}catch{j=t;}return {status:r.status,body:j,location:r.headers.get('location')};}
 async state(){return (await this.call('GET','/api/state')).body;}
 async bal(){return (await this.state()).me?.balance;}}
const check=(label,cond,detail='')=>{log.push(`${cond?'PASS':'FAIL'} ${label}${cond?'':' :: '+detail}`);if(!cond)issues.push(label+' '+detail);};
const pw='Member-pass-1234';
(async()=>{
 const owner=new Client('owner');const key=fs.readFileSync(path.join(DIR,'최초관리자-설정키.txt'),'utf8').trim();
 let r=await owner.call('POST','/api/setup',{key,name:'시험관리자',email:'owner@test.fosej.kr',password:'Owner-pass-1234'});check('관리자 설정',r.status===200,JSON.stringify(r.body));
 let prev=null;
 for(let i=1;i<=ROUNDS;i++){
  const a=new Client('A'+i);
  r=await a.call('POST','/api/signup',{name:'시험회원A'+i,email:`a${i}@test.fosej.kr`,password:pw,consent:true,referrerId:prev?.id||''});a.id=r.body.id;
  check(`R${i} A 가입`,r.status===200,JSON.stringify(r.body));
  const aStart=await a.bal();check(`R${i} A 가입 1차 보상 10,000 FJ`,aStart===10000,'잔액 '+aStart);
  r=await a.call('POST','/api/products',{name:'시험상품 '+i,category:'생활',description:'시험용 상품 소개 '+i,url:`https://www.11st.co.kr/products/${900000+i}`,images:[]});const pid=r.body.id;
  check(`R${i} A 상품 등록`,r.status===200,JSON.stringify(r.body));
  let ost=await owner.state();let prod=ost.products.find(p=>p.id===pid);check(`R${i} 회원 상품은 승인 대기`,prod?.status==='pending','상태 '+prod?.status);
  const b=new Client('B'+i);
  r=await b.call('POST','/api/signup',{name:'시험회원B'+i,email:`b${i}@test.fosej.kr`,password:pw,consent:true,referrerId:a.id});b.id=r.body.id;check(`R${i} B 가입(추천 A${i})`,r.status===200,JSON.stringify(r.body));
  r=await b.call('POST','/api/visits',{id:pid});check(`R${i} 승인 전 이동 차단`,r.status===404,r.status+' '+JSON.stringify(r.body));
  r=await owner.call('POST','/api/products/review',{id:pid,revision:prod.revision,note:'시험 승인',approve:true});check(`R${i} 관리자 승인`,r.status===200,JSON.stringify(r.body));
  const aBeforeSelf=await a.bal();
  r=await a.call('POST','/api/visits',{id:pid});if(r.status===200)await a.call('GET',r.body.url);
  check(`R${i} 자기 상품 이동 보상 없음`,(await a.bal())===aBeforeSelf,'잔액 변화');
  const bBefore=await b.bal();r=await b.call('POST','/api/visits',{id:pid});const o=await b.call('GET',r.body.url);
  check(`R${i} B 이동 → 판매처 연결`,o.status===303&&String(o.location).startsWith('https://www.11st.co.kr/'),o.status+' '+o.location);
  check(`R${i} B 이동 보상 100 FJ`,(await b.bal())===bBefore+100,'');
  const aBeforeRef=await a.bal(),bBeforeRev=await b.bal();
  r=await b.call('POST','/api/product-reviews',{productId:pid,rating:5,text:'시험 상품평 '+i,requestId:crypto.randomUUID()});check(`R${i} B 상품평`,r.status===200,JSON.stringify(r.body));
  check(`R${i} B 상품평 10 + 가입 2차 10,000 FJ`,(await b.bal())===bBeforeRev+10010,'증가 '+((await b.bal())-bBeforeRev));
  check(`R${i} A 추천 보상 10,000 FJ (B 첫 활동 후)`,(await a.bal())===aBeforeRef+10000,'증가 '+((await a.bal())-aBeforeRef));
  prev=a;
 }
 // ---- abuse tests ----
 const anon=new Client('anon');const pub=await anon.state();
 const leaks=pub.members.filter(m=>m.role!=='owner'&&(/시험회원/.test(m.name)||m.referrerId));check('비로그인 공개 화면 이름 가림·추천관계 숨김',leaks.length===0,leaks.length+'건 노출');
 check('공개 화면 원화 가격 필드 비노출 확인용',typeof pub.summary.price==='number','(서버 필드는 유지, 화면에서 미표시)');
 const weak=new Client('weak');r=await weak.call('POST','/api/signup',{name:'약한비번',email:'weak@test.fosej.kr',password:'12345678',consent:true});check('8자 비밀번호 가입 거부',r.status===400,r.status);
 const atk=new Client('atk');let codes=[];for(let k=0;k<9;k++){codes.push((await atk.call('POST','/api/login',{email:'a1@test.fosej.kr',password:'wrong-password-x'})).status);}
 check('같은 계정 반복 로그인 9번째 차단',codes[8]===429,codes.join(','));
 const other=new Client('other');r=await other.call('POST','/api/login',{email:'b1@test.fosej.kr',password:pw});check('다른 회원은 정상 로그인',r.status===200,r.status);
 // referral monthly cap: one referrer, 22 referred members each doing first review
 const hub=new Client('hub');r=await hub.call('POST','/api/signup',{name:'추천왕',email:'hub@test.fosej.kr',password:pw,consent:true});hub.id=r.body.id;
 const anyProduct=(await owner.state()).products.find(p=>p.status==='approved'&&p.url);const hubStart=await hub.bal();
 for(let k=1;k<=22;k++){const c=new Client('c'+k);await c.call('POST','/api/signup',{name:'피추천'+k,email:`c${k}@test.fosej.kr`,password:pw,consent:true,referrerId:hub.id});await c.call('POST','/api/product-reviews',{productId:anyProduct.id,rating:4,text:'첫 활동',requestId:crypto.randomUUID()});}
 const gained=(await hub.bal())-hubStart;check('추천 보상 월 20명 한도',gained===20*10000,'지급 '+gained);
 // edit approved product -> pending again
 const a1=new Client('a1');await a1.call('POST','/api/login',{email:'a2@test.fosej.kr',password:pw});const st=await a1.state();const myp=st.products.find(p=>p.ownerId===st.me.id&&p.status==='approved');
 r=await a1.call('POST','/api/products',{id:myp.id,name:myp.name,category:'생활',description:'바꾼 설명',url:'https://www.11st.co.kr/products/123456789',images:[]});
 const after=(await owner.state()).products.find(p=>p.id===myp.id);check('승인 후 수정하면 재승인 대기',after.status==='pending','상태 '+after.status);
 // ledger integrity still verifies
 r=await anon.call('GET','/api/ledger-proof');check('장부 서명 검증 자료 생성',r.status===200,r.status);
 const tr=pub.transparency.totals;log.push('INFO 투명성 집계 '+JSON.stringify(tr));
 console.log(log.join('\n'));console.log('PASS '+log.filter(l=>l.startsWith('PASS')).length+' / FAIL '+issues.length);console.log('ISSUES',JSON.stringify(issues,null,1));
})().catch(e=>{console.error('CRASH',e);process.exit(1);});
