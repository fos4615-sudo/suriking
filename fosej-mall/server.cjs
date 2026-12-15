'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {createAPI}=require('./community-http.cjs');
const {publicConfig,csp}=require('./public-config.cjs');
const pub=publicConfig();
// AdSense loads only in internet mode with FOSEJ_ADSENSE=1; locally the strict CSP would block it, so the tag is removed.
const ADSENSE_TAG='<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7440251533050416" crossorigin="anonymous"></script>';
const adsenseTag=html=>{const re=/<script async src="https:\/\/pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js\?client=ca-pub-\d+"\s+crossorigin="anonymous"><\/script>\s*/g;const clean=html.replace(re,'');return pub.adsense?clean.replace('</head>',ADSENSE_TAG+'</head>'):clean;};
const allowedHosts=new Set(['127.0.0.1:8080','localhost:8080',...pub.hosts]);
const host='127.0.0.1',port=8080;
const root=path.join(__dirname,'public');
const api=createAPI({publicConfig:pub});
// Korea midnight is detected from persisted close dates; restart catches up missed days.
const dailyTick=()=>api.dailyTick().catch(()=>console.error('Daily close/distribution needs administrator attention.'));
dailyTick();setInterval(dailyTick,15000).unref();
const operationsTick=()=>{try{api.operationsTick();}catch{console.error('운영 점검 보고서 저장 실패');}};operationsTick();setInterval(operationsTick,300000).unref();
const catalogTick=()=>api.catalogTick().catch(()=>console.error('Daily catalog requires attention'));
setInterval(catalogTick,60000).unref();setTimeout(catalogTick,5000).unref();
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8'};
// Only public assets are served; scripts and logs stay outside this directory.
const assets=new Map(fs.readdirSync(root,{withFileTypes:true}).filter(d=>d.isFile()).map(d=>['/'+d.name,path.join(root,d.name)]));
assets.set('/',path.join(root,'index.html'));
const server=http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Referrer-Policy','same-origin');
 res.setHeader('Content-Security-Policy',csp(pub));
 if(pub.enabled)res.setHeader('Strict-Transport-Security','max-age=31536000');
 res.setHeader('X-Frame-Options','DENY');
 res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
 if(!allowedHosts.has(req.headers.host)){res.writeHead(403);res.end('Forbidden host');return;}
 let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1:8080').pathname);}catch{res.writeHead(400);res.end('Bad request');return;}
 if(await api(req,res,pathname))return;
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{'Allow':'GET, HEAD'});res.end();return;}
 if(pathname==='/__fosej_health'){
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});
  res.end(req.method==='HEAD'?undefined:JSON.stringify({app:'fosej-local-dashboard',pid:process.pid,url:'http://127.0.0.1:8080',version:'4bf2c20f2b7d8e7e3db80bb4e95395f0a018a01c'}));return;
 }
 const target=assets.get(pathname);
 if(!target){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Not found');return;}
 fs.readFile(target,(error,body)=>{
  if(error){res.writeHead(500);res.end('Unable to read asset');return;}
  if(target.endsWith('index.html'))body=Buffer.from(adsenseTag(body.toString('utf8')),'utf8');
  res.writeHead(200,{'Content-Type':types[path.extname(target)]||'application/octet-stream','Content-Length':body.length});
  res.end(req.method==='HEAD'?undefined:body);
 });
});
server.on('error',error=>{console.error(error.code==='EADDRINUSE'?'Port 8080 is already in use. Stop the other service or choose a different port.':error.message);process.exitCode=1;});
server.listen(port,host,()=>console.log('FOSEJ dashboard is running at http://127.0.0.1:8080'+(pub.enabled?' · public: '+pub.origins.join(', '):'')));
