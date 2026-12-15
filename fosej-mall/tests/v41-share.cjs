'use strict';
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');process.env.FOSEJ_VAULT_PASSWORD='test-only-password-not-real';
const APP=require('node:path').resolve(process.argv[2]),DIR=process.argv[3];const {createStore}=require(path.join(APP,'community-store.cjs'));
let t=Date.parse('2026-10-05T03:00:00Z');const s=createStore(DIR,{clock:()=>new Date(t),mailTransportFactory:()=>({sendMail:async()=>({accepted:[]})})});
const log=[];const ok=(l,c,d='')=>log.push((c?'PASS ':'FAIL ')+l+(c?'':' :: '+d));const throws=(fn)=>{try{fn();return null;}catch(e){return e;}};
const key=fs.readFileSync(path.join(DIR,'최초관리자-설정키.txt'),'utf8').trim();const o=s.setup({key,name:'관리자',email:'o@t.kr',password:'Owner-pass-1234'});const ow=s.getUser(o.id);
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const prods=[];for(let i=0;i<12;i++){const r=s.submitProduct(ow,{name:'상품'+i,category:'생활',description:'설명',url:'https://www.11st.co.kr/products/'+(5000+i),images:[]});prods.push(r.id);}
const mem=[];for(let i=1;i<=5;i++){const u=s.signup({name:'회원'+i,email:`u${i}@t.kr`,password:'Member-pass-1234',consent:true});mem.push(s.getUser(u.id));}
// activity in October: member i visits i products and writes reviews on first i products
mem.forEach((u,i)=>{for(let k=0;k<=i;k++){s.rewardVisit(u,prods[k]);s.addProductReview(u,{productId:prods[k],rating:5,text:'후기',requestId:crypto.randomUUID()});}});
let e;// v5: home-repair story feature removed — story flag ignored, no reward, no decide API
const before=mem[0].balance;const post=s.addBoardPost(mem[0],{title:'일반 글',body:'사진 공유',requestId:crypto.randomUUID(),files:[{name:'a.png',base64:png}],story:true,productId:prods[0]});
ok('story 신청값 무시 · 보상 없음',s.getUser(mem[0].id).balance===before,'');
ok('게시판 목록에 story 필드 없음',!('story' in s.boardPosts().find(p=>p.id===post.id))&&!('storyStatus' in s.boardPosts().find(p=>p.id===post.id)));
ok('decideStory 기능 제거',typeof s.decideStory==='undefined');
// revenue in October
s.submitRevenue(ow,{amount:1000000,label:'쿠팡파트너스 10월',reference:'CP-2026-10',confirmPaid:true});
e=throws(()=>s.runRevenueShare(ow,{month:'2026-10',confirm:true}));ok('진행 중인 달 환원 거부',e&&e.status===400,e?.message);
t=Date.parse('2026-11-03T03:00:00Z');
const st=s.read(ow);const p=st.share.preview;ok('환원 미리보기: 풀 500,000 FJ(50%), 상한 5,000',p.month==='2026-10'&&p.pool===500000&&p.cap===5000,JSON.stringify({m:p.month,pool:p.pool,cap:p.cap}));
ok('최종 관리자 환원 대상 제외',!p.payouts.some(x=>x.userId===ow.id));
ok('점수 계산: 회원5 = 이동5 + 상품평25 = 30점',p.payouts.find(x=>x.userId===mem[4].id)?.score===30,JSON.stringify(p.payouts.map(x=>x.score)));
ok('회원1 = 이동1 + 상품평5 = 6점',p.payouts.find(x=>x.userId===mem[0].id)?.score===6,'');
ok('점수 규칙에 story 없음',!('story' in st.share.scoreRule));
ok('1인 상한 적용(모두 5,000 이하)',p.payouts.every(x=>x.amount<=5000),'');
const b5=s.getUser(mem[4].id).balance;e=throws(()=>s.runRevenueShare(ow,{month:'2026-10'}));ok('확인 없이 실행 거부',e&&e.status===400);
const r=s.runRevenueShare(ow,{month:'2026-10',confirm:true});ok('환원 실행',r.members===5&&r.paid===p.paid,JSON.stringify(r));
ok('회원5 잔액 증가 = 환원액',s.getUser(mem[4].id).balance===b5+p.payouts.find(x=>x.userId===mem[4].id).amount);
e=throws(()=>s.runRevenueShare(ow,{month:'2026-10',confirm:true}));ok('같은 달 두 번 환원 거부',e&&e.status===409,e?.status);
const pub=s.read(null);ok('운영 보고에 환원 기록·관리자 보유량 공개',pub.share.shares.length===1&&pub.share.ownerHoldings===ow.balance,'');
ok('투명성 집계 share · story 항목 없음',pub.transparency.totals.share===r.paid&&!('story' in pub.transparency.totals),JSON.stringify(pub.transparency.totals));
s.configureRedemption(ow,{monthlyBudget:50000,enabled:true,confirmFunded:true});e=throws(()=>s.requestRedemption(ow,{amount:5000}));ok('최종 관리자 상품권 교환 거부',e&&e.status===403,e?.status);
{const sm=s.read(null).summary;const exp=sm.totalRevenue*0.5/sm.circulating;
ok('수입 기준가 = 누적수입×50%÷유통FJ(관리자 포함)',Math.abs(sm.fjPrice-exp)<1e-12&&sm.priceRate===0.5&&sm.circulating===100000000000-sm.reserve,JSON.stringify({p:sm.fjPrice,c:sm.circulating,r:sm.totalRevenue}));
ok('유통 FJ에 관리자 보유분 포함',sm.circulating>=ow.balance);
const before=s.read(null).summary.fjPrice;s.submitRevenue(ow,{amount:2000000,label:'추가',reference:'CP-X',confirmPaid:true});ok('수입 증가 시 기준가 상승',s.read(null).summary.fjPrice>before);}
s.verify();ok('장부 서명 검증 정상',true);
console.log(log.join('\n'));console.log('PASS '+log.filter(l=>l.startsWith('PASS')).length+' / FAIL '+log.filter(l=>l.startsWith('FAIL')).length);
