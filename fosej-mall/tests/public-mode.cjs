'use strict';
// Starts server.cjs from a throwaway copy (empty test ledger) in local mode and in internet mode and checks hosts, origins, cookies, CSP, AdSense, ads.txt, client-IP rate limit.
const {spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const SRC=path.resolve(process.argv[2]),TMP=fs.mkdtempSync('/tmp/fosej-pub-');
fs.cpSync(SRC,TMP,{recursive:true,filter:s=>!/\/(data|\.git|_backup[^/]*|_tests[^/]*|_legacy-public)(\/|$)/.test(s)});
const log=[];const ok=(l,c,d='')=>log.push((c?'PASS ':'FAIL ')+l+(c?'':' :: '+d));
const req=(o,body)=>new Promise((res,rej)=>{const r=http.request({host:'127.0.0.1',port:8080,...o},x=>{let b='';x.on('data',c=>b+=c);x.on('end',()=>res({status:x.statusCode,headers:x.headers,body:b}));});r.on('error',rej);if(body)r.write(body);r.end();});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function start(env){const p=spawn(process.execPath,['server.cjs'],{cwd:TMP,env:{...process.env,FOSEJ_VAULT_PASSWORD:'test-only-password-not-real',...env},stdio:['ignore','pipe','pipe']});let out='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>out+=d);for(let i=0;i<50;i++){await wait(200);if(out.includes('running at'))break;}return {p,out:()=>out};}
const json=(m,p,host,origin,body,extra={})=>req({method:m,path:p,headers:{Host:host,'Content-Type':'application/json',...(origin?{Origin:origin}:{}),...extra}},body?JSON.stringify(body):undefined);
(async()=>{
 // local mode
 let s=await start({});
 let r=await req({path:'/',headers:{Host:'127.0.0.1:8080'}});
 ok('로컬: 127.0.0.1 접속 200',r.status===200,r.status);ok('로컬: 엄격한 CSP 유지',r.headers['content-security-policy'].startsWith("default-src 'self'; script-src 'self';"));
 ok('로컬: 애드센스 태그 없음(CSP 충돌 방지)',!r.body.includes('adsbygoogle'));ok('로컬: HSTS 없음',!r.headers['strict-transport-security']);
 r=await req({path:'/',headers:{Host:'suriking.kr'}});ok('로컬: 외부 도메인 Host 거부',r.status===403,r.status);
 s.p.kill();await wait(500);
 // internet mode
 const O='https://suriking.co.kr,https://www.suriking.co.kr,https://suriking.kr,https://www.suriking.kr';
 s=await start({FOSEJ_PUBLIC_ORIGINS:O,FOSEJ_ADSENSE:'1'});
 ok('공개: 시작 로그에 공개 주소 표시',s.out().includes('public: https://suriking.co.kr'),s.out());
 for(const h of ['suriking.co.kr','www.suriking.co.kr','suriking.kr','www.suriking.kr']){r=await req({path:'/',headers:{Host:h}});ok('공개: '+h+' 접속 200',r.status===200,r.status);}
 ok('공개: HSTS 설정',/max-age=31536000/.test(r.headers['strict-transport-security']||''));
 ok('공개: CSP에 애드센스 허용',r.headers['content-security-policy'].includes('pagead2.googlesyndication.com')&&r.headers['content-security-policy'].includes("frame-ancestors 'none'"));
 ok('공개: 애드센스 태그 정확히 1개, head 안',(r.body.match(/adsbygoogle\.js/g)||[]).length===1&&r.body.indexOf('adsbygoogle')<r.body.indexOf('</head>'));
 r=await req({path:'/',headers:{Host:'evil.example'}});ok('공개: 등록 안 된 도메인 거부',r.status===403,r.status);
 r=await req({path:'/ads.txt',headers:{Host:'suriking.kr'}});ok('공개: ads.txt 제공',r.status===200&&/text\/plain/.test(r.headers['content-type'])&&r.body.includes('pub-7440251533050416, DIRECT'),r.status+' '+r.body);
 r=await json('POST','/api/login','suriking.kr','https://evil.example',{email:'x@t.kr',password:'Wrong-pass-1234'});ok('공개: 다른 출처 요청 거부',r.status===403,r.status+r.body);
 r=await json('POST','/api/login','suriking.kr','https://suriking.kr',{email:'x@t.kr',password:'Wrong-pass-1234'});ok('공개: 자기 출처 요청 허용(로그인 실패는 정상)',r.status!==403,r.status+r.body);
 // owner setup + secure cookie
 const key=fs.readFileSync(path.join(TMP,'data','최초관리자-설정키.txt'),'utf8').trim();
 r=await json('POST','/api/setup','suriking.co.kr','https://suriking.co.kr',{key,name:'관리자',email:'o@t.kr',password:'Owner-pass-1234'});
 const sc=String(r.headers['set-cookie']||'');ok('공개: 세션 쿠키 Secure·HttpOnly',/fosej_session=/.test(sc)&&/; Secure/.test(sc)&&/HttpOnly/.test(sc),r.status+' '+sc+' '+r.body);
 // client IP rate limit via X-Forwarded-For
 let blocked=0;for(let i=0;i<125;i++){r=await json('POST','/api/login','suriking.kr','https://suriking.kr',{email:'z'+i+'@t.kr',password:'Wrong-pass-1234'},{'X-Forwarded-For':'203.0.113.7'});if(r.status===429)blocked++;}
 ok('공개: 같은 IP 과다 요청 차단',blocked>0,blocked);
 r=await json('POST','/api/login','suriking.kr','https://suriking.kr',{email:'q@t.kr',password:'Wrong-pass-1234'},{'X-Forwarded-For':'198.51.100.9'});ok('공개: 다른 IP는 영향 없음',r.status!==429,r.status);
 r=await json('POST','/api/login','suriking.kr','https://suriking.kr',{email:'q2@t.kr',password:'Wrong-pass-1234'},{'X-Forwarded-For':'1.2.3.4, 203.0.113.7'});ok('공개: 위조한 앞쪽 IP로 우회 불가(마지막 IP 기준)',r.status===429,r.status);
 s.p.kill();await wait(300);
 let bad;try{require(path.join(TMP,'public-config.cjs')).publicConfig({FOSEJ_PUBLIC_ORIGINS:'http://suriking.kr'});}catch(e){bad=e;}ok('설정: http 주소는 거부',!!bad);
 fs.rmSync(TMP,{recursive:true,force:true});
 console.log(log.join('\n'));console.log('PASS '+log.filter(l=>l.startsWith('PASS')).length+' / FAIL '+log.filter(l=>l.startsWith('FAIL')).length);
})().catch(e=>{console.error(e);process.exit(1);});
