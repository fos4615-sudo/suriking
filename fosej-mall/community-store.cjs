'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createMarketplace,identify}=require('./marketplace-api.cjs');
const {dayKey,targetKey}=require('./visit-rewards.cjs');
const {transparency}=require('./transparency.cjs');
const {openLedger}=require('./secure-ledger.cjs');
const {createWitness}=require('./witness-service.cjs');
const {createProductReviews}=require('./product-reviews.cjs');
const {createBoard}=require('./board-service.cjs');
const {createCash}=require('./cash-ledger.cjs');
const {createRewards}=require('./rewards-service.cjs');
const {createShare,SHARE_RATE}=require('./community-share.cjs');
const {createPasswordReset}=require('./password-reset.cjs');
const SUPPLY=100000000000;
const CATALOG=[['bag','에브리데이 캔버스 백','LIFESTYLE','일상을 함께하는 캔버스 백'],['headphones','무선 노이즈캔슬링 헤드폰','TECH & SOUND','음악에 집중하는 시간'],['bottle','데일리 텀블러 500ml','DAILY ESSENTIALS','매일 함께하는 텀블러'],['lamp','무드 포터블 테이블 램프','HOME & LIVING','공간을 밝히는 테이블 램프']];
const id=()=>crypto.randomUUID(),now=()=>new Date().toISOString();
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
function text(value,max=300){if(typeof value!=='string'||!value.trim()||value.trim().length>max)fail('입력값과 글자 수를 확인해 주세요.');return value.trim();}
function email(value){const v=text(value,160).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))fail('이메일 형식을 확인해 주세요.');return v;}
function password(value){if(typeof value!=='string'||value.length<10||value.length>128)fail('비밀번호는 10~128자로 입력해 주세요.');return value;}
function hashPassword(value){const salt=crypto.randomBytes(16).toString('hex');return salt+':'+crypto.scryptSync(password(value),salt,64).toString('hex');}
function verifyPassword(value,saved){if(typeof value!=='string'||value.length>128)return false;const [salt,hash]=saved.split(':');return crypto.timingSafeEqual(crypto.scryptSync(value,salt,64),Buffer.from(hash,'hex'));}
function safeURL(value){let u;try{u=new URL(text(value,2000));}catch{fail('올바른 상품 판매 페이지 주소를 입력해 주세요.');}if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)fail('로그인 정보나 # 표시가 없는 HTTPS 상품 주소만 등록할 수 있습니다.');const host=u.hostname.toLowerCase();if(!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host)||/(^|\.)(localhost|local|internal|test|invalid|example|onion)$/.test(host)||host.endsWith('.example.com')||['example.com','example.org','example.net'].includes(host))fail('공개 판매 사이트의 주소만 등록할 수 있습니다.');if(u.pathname==='/'&&!u.search)fail('쇼핑몰 첫 화면이 아닌 실제 상품 판매 페이지를 입력해 주세요.');return u.href;}
const maskName=n=>{const t=String(n||'회원').trim();return t.slice(0,1)+'*'.repeat(Math.min(2,Math.max(1,t.length-1)));};
// Policy v1.0 (2026-11-05): signup/referral tiers by member count at signup time; pool cap 250억 FJ.
const SIGNUP_TIERS=[[10000,20000,10000],[50000,10000,5000],[200000,5000,2500],[1000000,3000,1500],[5000000,2000,1000],[Infinity,200,100]];
const SIGNUP_POOL=25000000000,REFERRAL_MONTHLY_CAP=20;
const DUMMY_HASH='00000000000000000000000000000000:'+'0'.repeat(128);
function createStore(directory,options={}){
 const clock=options.clock||(()=>new Date()),now=()=>clock().toISOString();
 fs.mkdirSync(directory,{recursive:true});const file=path.join(directory,'community.json'),keyFile=path.join(directory,'최초관리자-설정키.txt');
 const ledger=openLedger(directory,{version:1,users:[],claims:[],products:CATALOG.map(([id,name,category,description])=>({id,name,category,description,images:[],url:'',status:'draft',ownerId:null,created:now(),revision:1})),revenues:[],transfers:[],audit:[]});let db=ledger.db;
 if(db.version!==1||!Array.isArray(db.users))throw Error('Invalid community data. Restore a verified backup.');
 if(!db.users.some(u=>u.role==='owner')&&!fs.existsSync(keyFile))fs.writeFileSync(keyFile,crypto.randomBytes(24).toString('hex'),{mode:0o600});
 const marketplace=options.marketplace||createMarketplace(directory);
 const persist=()=>ledger.save(db);
 if(!fs.existsSync(file))persist();
 let witness;
 const commit=fn=>{const backup=structuredClone(db);try{const result=fn();persist();return result;}catch(e){db=backup;throw e;}};
 const transaction=fn=>{witness?.closeDue();return commit(fn);};
 const audit=(actor,action,target)=>db.audit.push({id:id(),actorId:actor?.id||'setup',action,target,date:now()});
 const userPublic=u=>({id:u.id,name:u.name,role:u.role,status:u.status,balance:u.balance,created:u.created,referrerId:u.referrerId||''});
 const privateUser=u=>({...userPublic(u),email:u.email});
 const requireMember=u=>{if(!u||u.status!=='active')fail('로그인이 필요합니다.',401);return u;};
 const requireOwner=u=>{requireMember(u);if(u.role!=='owner')fail('최종 관리자만 사용할 수 있습니다.',403);return u;};
 const visitStatus=user=>{const rows=db.transfers.filter(t=>t.kind==='visit'&&t.userId===user?.id&&t.day===dayKey(clock()));return {count:rows.length,earned:rows.reduce((n,t)=>n+t.amount,0),amount:100,limit:10};};
 const reserve=()=>SUPPLY-db.users.reduce((sum,u)=>sum+u.balance,0);
 const transfer=(user,amount,title,relatedId='')=>{if(reserve()<amount)fail('운영 준비금이 부족합니다.');user.balance+=amount;db.transfers.push({id:id(),userId:user.id,amount,title,relatedId,date:now()});};
 const signupPoolUsed=()=>db.transfers.filter(t=>/^(신규 가입 보너스|추천 가입 보너스)/.test(t.title)).reduce((n,t)=>n+t.amount,0)+db.users.reduce((n,u)=>n+(u.pendingSignupBonus||0)+(u.pendingReferral?.amount||0),0);
 function signupTier(){const members=db.users.length;let i=SIGNUP_TIERS.findIndex(t=>members<t[0]);if(signupPoolUsed()>=SIGNUP_POOL*0.9)i=Math.min(SIGNUP_TIERS.length-1,i+1);return {signup:SIGNUP_TIERS[i][1],referral:SIGNUP_TIERS[i][2],stage:i+1};}
 // First real activity (first product review) releases the second half of the signup bonus and the referrer's bonus.
 function settleActivity(u){if(!u||u.status!=='active')return;if(u.pendingSignupBonus>0&&reserve()>=u.pendingSignupBonus){transfer(u,u.pendingSignupBonus,'신규 가입 보너스 2차 · 첫 활동 확인');u.pendingSignupBonus=0;}
  const p=u.pendingReferral;if(!p)return;const ref=db.users.find(x=>x.id===p.referrerId&&x.status==='active');const month=dayKey(clock()).slice(0,7);
  const paid=ref?db.transfers.filter(t=>t.userId===ref.id&&t.title==='추천 가입 보너스'&&dayKey(new Date(t.date)).slice(0,7)===month).length:0;
  if(ref&&paid<REFERRAL_MONTHLY_CAP&&reserve()>=p.amount){transfer(ref,p.amount,'추천 가입 보너스',u.id);u.pendingReferral=null;}else if(!ref||paid>=REFERRAL_MONTHLY_CAP){u.pendingReferral=null;audit(u,ref?'추천 보상 월 한도 초과로 미지급':'추천인 비활성으로 추천 보상 미지급',p.referrerId);}}
 function validateProduct(data){const raw=data.sellingPrice;const sellingPrice=raw===undefined||raw===null||raw===''?null:Number(raw);if(sellingPrice!==null&&((typeof raw!=='string'&&typeof raw!=='number')||!Number.isSafeInteger(sellingPrice)||sellingPrice<0||sellingPrice>1000000000000))fail('참고 가격은 0원 이상 1조 원 이하의 정수로 입력해 주세요.');const images=data.images||[];if(!Array.isArray(images)||images.length>4||images.some(s=>typeof s!=='string'||s.length>700000||!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(s)))fail('JPG·PNG·WEBP 이미지 최대 4장만 저장할 수 있습니다.');const hubDomain=String(data.hubDomain||'');if(!['','goods','tour','travel','leisure','home','property','service'].includes(hubDomain))fail('홍보 분야를 확인해 주세요.');return {hubDomain,name:text(data.name,100),category:text(data.category||'회원 추천',40),description:text(data.description,3000),url:safeURL(data.url),images,sellingPrice,priceRecordedAt:sellingPrice===null?null:now()};}
 function summary(){const total=db.revenues.filter(r=>r.status==='approved').reduce((sum,r)=>sum+r.amount,0);const circulating=SUPPLY-reserve();return {totalRevenue:total,supply:SUPPLY,price:total/SUPPLY,fjPrice:circulating>0?total*SHARE_RATE/circulating:0,priceRate:SHARE_RATE,circulating,reserve:reserve(),memberCoins:SUPPLY-reserve(),memberCount:db.users.length,productCount:db.products.filter(p=>p.status==='approved').length};}
 const productReviews=createProductReviews({getDB:()=>db,transaction,member:requireMember,audit,clock,reward:(userId,p,reviewId)=>{const u=db.users.find(x=>x.id===userId),key=targetKey(p.url);settleActivity(u);if(db.transfers.some(t=>t.kind==='review'&&t.userId===userId&&(t.relatedId===p.id||t.targetKey===key)))return {amount:0,reason:'already-paid'};if(reserve()<10)return {amount:0,reason:'reserve'};transfer(u,10,'상품평·의견 작성 보상 · '+p.name,p.id);Object.assign(db.transfers[db.transfers.length-1],{kind:'review',targetKey:key,reviewId});return {amount:10,reason:'paid'};}});
 const board=createBoard({getDB:()=>db,transaction,member:requireMember,audit,clock});
 const cash=createCash({getDB:()=>db,transaction,owner:requireOwner,audit,clock,supply:SUPPLY});
 const share=createShare({getDB:()=>db,transaction,owner:requireOwner,audit,clock,transfer,reserve,dayKey});
 const rewards=createRewards({getDB:()=>db,transaction,member:requireMember,owner:requireOwner,audit,clock,transfer,reserve,dayKey});
 witness=createWitness({getDB:()=>db,commit,ledger,clock,member:requireMember,owner:requireOwner,transportFactory:options.mailTransportFactory});
 const passwordReset=createPasswordReset({getDB:()=>db,transaction,clock,audit,hashPassword,normalizeEmail:email,transportFactory:options.mailTransportFactory});
 return {
  requestPasswordReset:(d,o)=>passwordReset.request(d,o),confirmPasswordReset:d=>passwordReset.confirm(d),resetPasswordOffline:(e,p)=>passwordReset.offline(e,p),
  productReviews:id=>productReviews.list(id),addProductReview:(u,d)=>productReviews.add(u,d),removeProductReview:(u,d)=>productReviews.remove(u,d),
  boardPosts:()=>board.list(),addBoardPost:(u,d)=>board.add(u,d),deleteBoardPost:(u,d)=>board.remove(u,d),boardFile:(p,f)=>board.file(p,f),
  removeProducts(user,ids){requireOwner(user);if(!Array.isArray(ids)||ids.length>1000)fail('삭제 대상을 확인해 주세요.');return transaction(()=>{let count=0;for(const p of db.products){if(ids.includes(p.id)&&p.status!=='deleted'){p.status='deleted';p.deletedAt=now();p.revision++;audit(user,'이미지·가격 미비 상품 삭제',p.id);count++;}}return {count};});},
  recordCash:(user,input)=>cash.add(user,input),
  attend:u=>rewards.attend(u),runRevenueShare:(u,d)=>share.run(u,d),requestRedemption:(u,d)=>rewards.request(u,d),reviewRedemption:(u,d)=>rewards.review(u,d),configureRedemption:(u,d)=>rewards.configure(u,d),
  closeDaily:()=>witness.closeDue(),dailyStatus:user=>witness.view(user),dailyProof:day=>witness.proof(day),dailyTick:()=>witness.tick(),sendWitnessMail:(u,d)=>witness.tick(u,d),sendWitnessCode:(u,d)=>witness.sendCode(u,d),configureMail:(u,d)=>witness.configure(u,d),requestWitnessCode:u=>witness.requestCode(u),witnessConsent:(u,d)=>witness.consent(u,d),acknowledgeDaily:(u,d)=>witness.acknowledge(u,d),
  verify:()=>ledger.check(),ledgerProof:()=>ledger.exportProof(),
  getUser:userId=>db.users.find(u=>u.id===userId),
  read(user){const owner=user?.role==='owner'&&user.status==='active';return {setupNeeded:!db.users.some(u=>u.role==='owner'),passwordReset:{available:passwordReset.mailReady()},me:user&&user.status==='active'?privateUser(user):null,security:ledger.proof(),cash:cash.view(user),summary:summary(),transparency:transparency(db),visitRewards:user?visitStatus(user):null,members:db.users.map(u=>owner?privateUser(u):u.id===user?.id?userPublic(u):{...userPublic(u),name:maskName(u.name),referrerId:'',created:String(u.created).slice(0,10)}),products:db.products.filter(p=>p.status!=='deleted').map(p=>({...p,url:p.status==='approved'||owner||p.ownerId===user?.id?p.url:'',reviewNote:owner||p.ownerId===user?.id?p.reviewNote||'':'',images:p.images})),revenues:db.revenues.filter(r=>r.status==='approved'||owner||r.ownerId===user?.id).map(r=>({id:r.id,amount:r.amount,status:r.status,label:r.label,date:r.date,approvedAt:r.approvedAt||'',ownerId:r.ownerId,reference:owner||r.ownerId===user?.id?r.reference:undefined,reviewNote:owner||r.ownerId===user?.id?r.reviewNote:undefined})),transfers:db.transfers.filter(t=>!['visit','review','attendance','attendance-bonus','redeem','redeem-refund','story','share'].includes(t.kind)||owner||t.userId===user?.id),integrations:owner?marketplace.status():undefined,permissions:{canContribute:!!user&&user.status==='active',canManage:owner},signupTier:signupTier(),rewards:rewards.view(user),share:share.view(user),audit:owner?db.audit.slice(-100).reverse():undefined};},
  setup(data){if(db.users.some(u=>u.role==='owner'))fail('최종 관리자 설정이 완료되었습니다.',409);const expected=fs.readFileSync(keyFile,'utf8').trim(),provided=String(data.key||'');if(provided.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(provided),Buffer.from(expected)))fail('PC에 저장된 초기 설정키를 확인해 주세요.',403);const account={id:id(),name:text(data.name,40),email:email(data.email),password:hashPassword(data.password),role:'owner',status:'active',balance:0,created:now()};return transaction(()=>{db.users.push(account);db.claims.push(account.email);transfer(account,100000,'최초 관리자 가입 보너스');audit(account,'최종 관리자 생성',account.id);return privateUser(account);});},
  login(data){const address=email(data.email),user=db.users.find(u=>u.email===address);if(!user){verifyPassword(String(data.password||''),DUMMY_HASH);fail('이메일 또는 비밀번호를 확인해 주세요.',401);}if(!verifyPassword(data.password,user.password)||user.status!=='active')fail('이메일 또는 비밀번호를 확인해 주세요.',401);return privateUser(user);},
  signup(data){if(!db.users.some(u=>u.role==='owner'))fail('최초 관리자 설정 후 가입할 수 있습니다.',409);const address=email(data.email);if(db.users.some(u=>u.email===address))fail('이미 등록된 이메일입니다.',409);if(data.consent!==true)fail('이메일 비공개 및 공개 회원 정보 안내에 동의해 주세요.');const ref=data.referrerId?db.users.find(u=>u.id===data.referrerId&&u.status==='active'):null;if(data.referrerId&&!ref)fail('활동 중인 추천인을 선택해 주세요.');if(ref?.email===address)fail('본인을 추천인으로 등록할 수 없습니다.');const tier=signupTier(),bonus=db.claims.includes(address)?0:tier.signup,first=Math.floor(bonus/2),refBonus=ref&&bonus?tier.referral:0;if(reserve()<bonus+refBonus)fail('보너스 준비금이 부족합니다.');const user={id:id(),name:text(data.name,40),email:address,password:hashPassword(data.password),role:'operator',status:'active',balance:0,created:now(),referrerId:ref?.id||'',pendingSignupBonus:bonus-first,pendingReferral:refBonus?{referrerId:ref.id,amount:refBonus}:null};return transaction(()=>{db.users.push(user);if(bonus){db.claims.push(address);transfer(user,first,'신규 가입 보너스');}audit(user,'회원가입',user.id);return privateUser(user);});},
  registerDailyProduct(data,evidence){
   const {SOURCES,identity}=require('./daily-catalog.cjs'),source=SOURCES.find(s=>s.id===evidence?.source),day=new Date(clock().getTime()+9*3600000).toISOString().slice(0,10),key=identity(data.url);
   if(!source||source.url!==evidence.sourceUrl||evidence.day!==day||!Number.isInteger(evidence.rank)||evidence.rank<1||evidence.rank>500||!key.startsWith(source.id+':')||!key.split(':')[1]||key.endsWith(':null'))fail('자동 등록 출처 검증 실패');
   const input=validateProduct(data);if(!Number.isSafeInteger(input.sellingPrice)||input.sellingPrice<=0)fail('자동 등록에는 확인된 상품 가격이 필요합니다.');if(input.images.length!==1)fail('자동 등록에는 확인된 대표 사진 1장이 필요합니다.');
   const existing=db.products.find(p=>identity(p.url)===key);if(existing)return {added:false,id:existing.id};
   if(db.products.filter(p=>p.autoImport?.day===day).length>=10)return {added:false,limit:true};
   const owner=db.users.find(u=>u.role==='owner'&&u.status==='active');if(!owner)fail('최종 관리자 계정이 필요합니다.');
   return transaction(()=>{const p={...input,id:id(),ownerId:owner.id,created:now(),revision:1,status:'approved',reviewedAt:'',reviewNote:'공개 인기 목록 자동 등록 · 판매량 및 재고 미확인',apiVerification:null,autoImport:{day,source:source.id,sourceUrl:source.url,rank:evidence.rank,checkedAt:now()}};db.products.push(p);audit({id:'system-daily-catalog'},'인기 상품 자동 등록',p.id);return {added:true,id:p.id};});
  },
  submitProduct(user,data){requireMember(user);const input=validateProduct(data);return transaction(()=>{let p=data.id?db.products.find(p=>p.id===data.id):null;if(p?.testImport)fail('시험 기록 상품은 일반 상품으로 수정할 수 없습니다.');if(data.id&&(!p||p.status==='deleted'))fail('상품을 찾을 수 없습니다.',404);if(p&&user.role!=='owner'&&p.ownerId&&p.ownerId!==user.id)fail('다른 회원의 상품은 최종 관리자만 수정할 수 있습니다.',403);if(!p){p={id:id(),ownerId:user.id,created:now(),revision:0};db.products.push(p);}Object.assign(p,input,{ownerId:p.ownerId||user.id,status:user.role==='owner'?'approved':'pending',revision:p.revision+1,reviewedAt:'',reviewNote:user.role==='owner'?'최종 관리자 등록 · 판매 여부 자동 검증 없음':'최종 관리자 확인 후 공개됩니다.',apiVerification:null});audit(user,'상품 링크 등록',p.id);return {id:p.id};});},
  async reviewProduct(user,data){requireOwner(user);return transaction(()=>{const p=db.products.find(p=>p.id===data.id);if(!p||p.status==='deleted')fail('상품을 찾을 수 없습니다.',404);if(p.revision!==data.revision)fail('상품이 변경되었습니다. 다시 확인해 주세요.',409);if(data.approve)safeURL(p.url);p.status=data.approve?'approved':'rejected';p.apiVerification=null;p.reviewNote=text(data.note,500);p.reviewedAt=now();audit(user,data.approve?'판매 링크 공개':'판매 링크 비공개',p.id);return {id:p.id};});},
  saveIntegration(user,data){requireOwner(user);const result=marketplace.save(data.provider,data);transaction(()=>audit(user,'API 인증정보 저장',data.provider));return result;},
  submitRevenue(user,data){requireOwner(user);if(data.confirmPaid!==true)fail('실제 정산 입금을 확인해 주세요.');if(!Number.isSafeInteger(data.amount)||data.amount<=0||data.amount>1000000000000)fail('광고 수입은 1원 이상 1조 원 이하의 정수로 입력해 주세요.');if(!Number.isSafeInteger(summary().totalRevenue+data.amount))fail('누적금액 한도를 초과합니다.');const reference=text(data.reference,200);if(db.revenues.some(r=>r.reference===reference&&r.status!=='rejected'))fail('이미 등록된 정산 번호입니다.',409);return transaction(()=>{const r={id:id(),ownerId:user.id,amount:data.amount,label:text(data.label,100),reference,status:'approved',date:now(),approvedAt:now()};db.revenues.push(r);audit(user,'정산 수입 등록',r.id);return {id:r.id};});},
  reviewRevenue(user,data){requireOwner(user);return transaction(()=>{const r=db.revenues.find(r=>r.id===data.id);if(!r)fail('수입 내역을 찾을 수 없습니다.',404);if(r.status!=='pending')fail('이미 처리된 내역입니다.',409);if(data.approve&&data.confirmPaid!==true)fail('실제 정산 입금을 확인해 주세요.');if(data.approve&&!Number.isSafeInteger(summary().totalRevenue+r.amount))fail('누적금액 한도를 초과합니다.');r.status=data.approve?'approved':'rejected';r.approvedAt=now();r.reviewNote=text(data.note,500);audit(user,data.approve?'정산 수입 확정':'정산 수입 반려',r.id);return {id:r.id};});},
  reverseRevenue(user,data){requireOwner(user);return transaction(()=>{const r=db.revenues.find(r=>r.id===data.id);if(!r||r.amount<=0||r.status!=='approved'||db.revenues.some(x=>x.reverses===r.id))fail('취소할 수 없는 수입 내역입니다.');const reason=text(data.note,300);const reversal={id:id(),ownerId:user.id,amount:-r.amount,label:'정산 취소: '+r.label,reference:'CANCEL-'+r.id,status:'approved',date:now(),approvedAt:now(),reverses:r.id,reviewNote:reason};db.revenues.push(reversal);audit(user,'정산 취소: '+reason,r.id);return {id:reversal.id};});},
  updateUser(user,data){requireOwner(user);return transaction(()=>{const target=db.users.find(u=>u.id===data.id);if(!target)fail('회원을 찾을 수 없습니다.',404);if(target.role==='owner')fail('최종 관리자 계정은 중지할 수 없습니다.');if(!['active','suspended'].includes(data.status))fail('올바른 상태를 선택해 주세요.');target.status=data.status;audit(user,'회원 상태: '+data.status,target.id);return {id:target.id};});},
  rewardVisit(user,productId){requireMember(user);const p=db.products.find(p=>p.id===productId&&p.status==='approved');if(p?.testImport)fail('시험 기록 상품은 추가 이동 보상을 지급하지 않습니다.');if(!p)fail('공개된 홍보 링크가 없습니다.',404);if(p.ownerId===user.id)return {amount:0,reason:'own-product'};const key=targetKey(safeURL(p.url)),day=dayKey(clock());
   return transaction(()=>{const today=visitStatus(user);if(db.transfers.some(t=>t.kind==='visit'&&t.userId===user.id&&t.day===day&&(t.targetKey===key||t.relatedId===p.id)))return {amount:0,reason:'duplicate'};if(today.count>=10)return {amount:0,reason:'daily-limit'};if(reserve()<100)return {amount:0,reason:'reserve'};transfer(user,100,'외부 사이트 이동 리워드 · '+p.name,p.id);Object.assign(db.transfers[db.transfers.length-1],{kind:'visit',day,targetKey:key});audit(user,'이동 리워드 100 FJ',p.id);return {amount:100,reason:'paid'};});
  },
  async outbound(productId){const p=db.products.find(p=>p.id===productId&&p.status==='approved');if(p?.testImport)fail('시험 기록 상품은 실제 판매처로 연결하지 않습니다.');if(!p)fail('공개된 판매처 링크가 없습니다.',404);return safeURL(p.url);}
 };
}
module.exports={createStore,safeURL,SUPPLY};


