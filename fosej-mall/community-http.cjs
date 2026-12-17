'use strict';
const crypto=require('node:crypto'),path=require('node:path');
const {createStore}=require('./community-store.cjs');
const {preview}=require('./link-preview.cjs');
function createAPI(options={}){
 const store=createStore(options.directory||path.join(__dirname,'data'),{clock:options.clock,mailTransportFactory:options.mailTransportFactory}),sessions=new Map(),limits=new Map();
 const operations=require('./operations.cjs').createOperations(options.operationsDirectory||path.join(options.directory||path.join(__dirname,'data'),'operations'));
 const dailyCatalog=require('./daily-catalog.cjs').createDailyCatalog({directory:path.join(options.directory||path.join(__dirname,'data'),'daily-catalog'),list:()=>store.read(null).products,add:(p,e)=>store.registerDailyProduct(p,e),enabled:()=>operations.input().settings.enabled});
 const inspectOperations=()=>operations.inspect(()=>store.read(null),()=>store.dailyStatus(null));
 const visitors=require('./visitor-stats.cjs').createVisitorStats(path.join(options.directory||path.join(__dirname,'data'),'analytics'));
 const boardViews=require('./board-views.cjs').createBoardViews(path.join(options.directory||path.join(__dirname,'data'),'analytics'));
 let boardViewWindow=0,boardViewRequests=0;
 let eventWindow=0,eventCount=0;
 const visits=new Map();
 let previewJobs=0;
 const base=options.base||'http://127.0.0.1:8080';
 const pub=options.publicConfig||require('./public-config.cjs').publicConfig(),secure=pub.enabled?'; Secure':'';
 const originOK=o=>o===base||o==='http://localhost:'+new URL(base).port||pub.origins.includes(o);
 const reply=(res,code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
 const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
 const cookie=req=>{const m=(req.headers.cookie||'').match(/(?:^|;\s*)fosej_session=([a-f0-9]{64})(?:;|$)/);return m?m[1]:'';};
 function user(req){const key=hash(cookie(req)),session=sessions.get(key);if(!session)return null;if(session.expires<Date.now()){sessions.delete(key);return null;}const u=store.getUser(session.userId);return u?.status==='active'?u:null;}
 function login(res,u){for(const [k,v]of sessions)if(v.expires<Date.now())sessions.delete(k);const token=crypto.randomBytes(32).toString('hex');sessions.set(hash(token),{userId:u.id,expires:Date.now()+8*3600000});res.setHeader('Set-Cookie',`fosej_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`);}
 async function body(req){let length=0,chunks=[];for await(const part of req){length+=part.length;if(length>4000000)throw Object.assign(Error('요청 용량을 초과했습니다.'),{status:413});chunks.push(part);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Object.assign(Error('잘못된 요청입니다.'),{status:400});}}
 const api=async function(req,res,pathname){
  if(!pathname.startsWith('/api/')&&!pathname.startsWith('/out/'))return false;
  try{
   if(req.method==='POST'&&pathname==='/api/visitors/event'){
    if(!originOK(req.headers.origin)){reply(res,403,{error:'동일 출처만 허용합니다.'});return true;}
    if(!(req.headers['content-type']||'').startsWith('application/json')){reply(res,415,{error:'JSON 요청이 필요합니다.'});return true;}
    if(Date.now()-eventWindow>60000){eventWindow=Date.now();eventCount=0;}if(++eventCount>2400){reply(res,429,{error:'집계 요청이 너무 많습니다.'});return true;}
    reply(res,200,visitors.record(await body(req)));return true;
   }
   store.verify();
   store.closeDaily();
   if(req.method==='GET'&&pathname==='/api/daily-status'){reply(res,200,store.dailyStatus(user(req)));return true;}
   if(req.method==='GET'&&pathname.startsWith('/api/daily-proof/')){res.setHeader('Content-Disposition','attachment; filename="fosej-daily.json"');reply(res,200,store.dailyProof(pathname.slice('/api/daily-proof/'.length)));return true;}
   if(req.method==='GET'&&pathname==='/api/ledger-proof'){res.setHeader('Content-Disposition','attachment; filename="fosej-ledger-proof.json"');reply(res,200,store.ledgerProof());return true;}
   const actor=user(req);
   if(req.method==='GET'&&pathname==='/api/visitors'){if(actor?.role!=='owner')throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});reply(res,200,visitors.report(new URL(req.url,base).searchParams.get('days')));return true;}
   if(req.method==='GET'&&pathname==='/api/hourly-mail'){if(actor?.role!=='owner'||options.directory)throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});reply(res,200,require('./hourly-mail.cjs').status());return true;}
   if(req.method==='GET'&&pathname==='/api/operations/input'){reply(res,200,operations.input());return true;}
   if(req.method==='GET'&&pathname==='/api/operations'){if(actor?.role!=='owner')throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});reply(res,200,{...operations.view(),catalog:dailyCatalog.view()});return true;}
   if(req.method==='GET'&&pathname==='/api/product-reviews'){reply(res,200,store.productReviews(new URL(req.url,base).searchParams.get('product')));return true;}
   if(req.method==='GET'&&pathname==='/api/board'){reply(res,200,store.boardPosts().map(p=>({...p,views:boardViews.count(p.id)})));return true;}
   if(req.method==='GET'&&pathname.startsWith('/api/board/file/')){const parts=pathname.split('/'),f=store.boardFile(parts[4],parts[5]);res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(f.name),'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});res.end(Buffer.from(f.base64,'base64'));return true;}
   if(req.method==='GET'&&pathname==='/api/state'){reply(res,200,store.read(actor));return true;}
   if(req.method==='GET'&&pathname.startsWith('/out/')){const productId=pathname.slice(5),target=await store.outbound(productId),ticket=new URL(req.url,base).searchParams.get('visit');if(ticket){const record=visits.get(ticket);visits.delete(ticket);if(!actor||!record||record.userId!==actor.id||record.productId!==productId||record.target!==target||record.expires<Date.now())throw Object.assign(Error('이동 요청이 만료되었습니다. 상품 화면에서 다시 클릭해 주세요.'),{status:403});store.rewardVisit(actor,productId);}res.writeHead(303,{Location:target,'Referrer-Policy':'no-referrer'});res.end();return true;}
   if(req.method!=='POST'){reply(res,405,{error:'지원하지 않는 요청입니다.'});return true;}
   if(!originOK(req.headers.origin)){reply(res,403,{error:'동일한 PC 서버 화면에서 요청해 주세요.'});return true;}
   if(!(req.headers['content-type']||'').startsWith('application/json')){reply(res,415,{error:'JSON 요청이 필요합니다.'});return true;}
   const limited=(key,max,ms)=>{const entry=limits.get(key)||{count:0,until:Date.now()+ms};if(entry.until<Date.now()){entry.count=0;entry.until=Date.now()+ms;}limits.set(key,entry);if(limits.size>5000)for(const [k,v]of limits)if(v.until<Date.now())limits.delete(k);return ++entry.count>max;};
   const authPath=['/api/login','/api/signup','/api/setup','/api/password-reset/request','/api/password-reset/confirm'].includes(pathname);
   if(authPath&&limited('ip:'+require('./public-config.cjs').clientIP(req,pub),120,60000)){reply(res,429,{error:'잠시 후 다시 시도해 주세요.'});return true;}
   const data=await body(req);if(!data||typeof data!=='object'||Array.isArray(data)){reply(res,400,{error:'잘못된 요청입니다.'});return true;}
   // Per-account limit: one person's retries no longer lock everyone else out (all local users share 127.0.0.1).
   if(authPath&&limited('acct:'+pathname+':'+String(data.email||data.token||'').trim().toLowerCase().slice(0,160),8,600000)){reply(res,429,{error:'이 계정의 시도가 많습니다. 10분 후 다시 시도해 주세요.'});return true;}
   let result;
   switch(pathname){
    case '/api/product-reviews':result=store.addProductReview(actor,data);break;
    case '/api/product-reviews/remove':result=store.removeProductReview(actor,data);break;
    case '/api/board/view':{
     if(typeof data.id!=='string'||!store.boardPosts().some(p=>p.id===data.id))throw Object.assign(Error('게시글을 찾을 수 없습니다.'),{status:404});
     if(Date.now()-boardViewWindow>60000){boardViewWindow=Date.now();boardViewRequests=0;}if(++boardViewRequests>120)throw Object.assign(Error('잠시 후 다시 조회해 주세요.'),{status:429});
     let viewer=(req.headers.cookie||'').match(/(?:^|;\s*)fosej_board_viewer=([a-f0-9]{64})(?:;|$)/)?.[1];
     if(!viewer){viewer=crypto.randomBytes(32).toString('hex');res.setHeader('Set-Cookie','fosej_board_viewer='+viewer+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000'+secure);}
     result=boardViews.record(data.id,viewer);break;
    }
    case '/api/board/posts':result=store.addBoardPost(actor,data);break;
    case '/api/board/delete':result=store.deleteBoardPost(actor,data);break;
    case '/api/cash/entries':result=store.recordCash(actor,data);break;
    case '/api/attendance':result=store.attend(actor);break;
    case '/api/revenue-share/run':result=store.runRevenueShare(actor,data);break;
    case '/api/redemptions':result=store.requestRedemption(actor,data);break;
    case '/api/redemptions/review':result=store.reviewRedemption(actor,data);break;
    case '/api/redemptions/settings':result=store.configureRedemption(actor,data);break;
    case '/api/catalog/control':if(actor?.role!=='owner')throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});result=dailyCatalog.control(data);break;
    case '/api/catalog/run':if(actor?.role!=='owner')throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});result=await dailyCatalog.run(true);break;
    case '/api/operations/control':if(actor?.role!=='owner')throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});result=operations.control(data,actor.id);break;
    case '/api/operations/check':if(actor?.role!=='owner')throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});result=inspectOperations();break;
    case '/api/witness/send':if(actor?.role!=='owner')throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});await store.sendWitnessMail(actor,data);result={ok:true};break;
    case '/api/witness/send-code':result=await store.sendWitnessCode(actor,data);break;
    case '/api/hourly-mail':if(actor?.role!=='owner'||options.directory)throw Object.assign(Error('최종 관리자만 사용할 수 있습니다.'),{status:403});result=await require('./hourly-mail.cjs').configure(data);break;
    case '/api/witness/mail':result=await store.configureMail(actor,data);break;
    case '/api/witness/code':result=await store.requestWitnessCode(actor);break;
    case '/api/witness/consent':result=store.witnessConsent(actor,data);break;
    case '/api/witness/acknowledge':result=store.acknowledgeDaily(actor,data);break;
    case '/api/setup':result=store.setup(data);login(res,result);break;
    case '/api/login':result=store.login(data);login(res,result);break;
    case '/api/password-reset/request':{const o=req.headers.origin;result=store.requestPasswordReset(data,{linkBase:pub.enabled?(pub.origins.includes(o)?o:pub.origins[0]):base});break;}
    case '/api/password-reset/confirm':{const r=store.confirmPasswordReset(data);for(const [k,v] of sessions)if(v.userId===r.userId)sessions.delete(k);result={ok:true,message:'비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요. 다른 기기의 로그인은 모두 끝났습니다.'};break;}
    case '/api/signup':result=store.signup(data);login(res,result);break;
    case '/api/logout':sessions.delete(hash(cookie(req)));res.setHeader('Set-Cookie','fosej_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'+secure);result={ok:true};break;
    case '/api/integrations':result=store.saveIntegration(actor,data);break;
    case '/api/link-preview':if(!actor)throw Object.assign(Error('로그인이 필요합니다.'),{status:401});if(previewJobs>=2)throw Object.assign(Error('이미지 확인 중입니다. 잠시 후 다시 시도해 주세요.'),{status:429});previewJobs++;try{result=await preview(data.url);}finally{previewJobs--;}break;
    case '/api/visits':{if(!actor)throw Object.assign(Error('로그인이 필요합니다.'),{status:401});const target=await store.outbound(data.id);for(const [k,v]of visits)if(v.expires<Date.now()||v.userId===actor.id)visits.delete(k);const ticket=crypto.randomBytes(24).toString('hex');visits.set(ticket,{userId:actor.id,productId:data.id,target,expires:Date.now()+120000});result={url:'/out/'+encodeURIComponent(data.id)+'?visit='+ticket};break;}
    case '/api/products':result=store.submitProduct(actor,data);break;
    case '/api/products/review':result=await store.reviewProduct(actor,data);break;
    case '/api/revenues':result=store.submitRevenue(actor,data);break;
    case '/api/revenues/review':result=store.reviewRevenue(actor,data);break;
    case '/api/revenues/reverse':result=store.reverseRevenue(actor,data);break;
    case '/api/members/status':result=store.updateUser(actor,data);break;
    default:reply(res,404,{error:'요청을 찾을 수 없습니다.'});return true;
   }
   reply(res,200,result);
  }catch(error){if(options.onError)options.onError(error);reply(res,error.status||500,{error:error.status?error.message:'저장 또는 처리에 실패했습니다. 변경 내용을 확인한 후 다시 시도해 주세요.'});}
  return true;
 };
 api.dailyTick=()=>store.dailyTick();
 api.operationsTick=inspectOperations;
 api.catalogTick=()=>dailyCatalog.tick();
 return api;
}
module.exports={createAPI};

