'use strict';
// Isolated test server: separate data dir, separate port, stubbed mail. Never touches the real ledger.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const APP=require('node:path').resolve(process.argv[2]), DIR=process.argv[3], PORT=Number(process.argv[4]||18080);
process.env.FOSEJ_VAULT_PASSWORD='test-only-password-not-real';
const {createAPI}=require(path.join(APP,'community-http.cjs'));
const base='http://127.0.0.1:'+PORT;
const api=createAPI({directory:DIR,base,operationsDirectory:path.join(DIR,'operations'),mailTransportFactory:()=>({sendMail:async m=>({accepted:[m.to]}),verify:async()=>true})});
http.createServer(async(req,res)=>{let p;try{p=decodeURIComponent(new URL(req.url,base).pathname);}catch{res.writeHead(400);return res.end();}if(await api(req,res,p))return;res.writeHead(404);res.end();}).listen(PORT,'127.0.0.1',()=>console.log('ready'));
