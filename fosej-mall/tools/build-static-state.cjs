'use strict';
// Builds public/static-state.json for the read-only preview on static hosting (GitHub Pages).
// Uses a throwaway ledger: no real members, emails or balances. Products come from the public daily-catalog list (name + seller link only).
// usage: node tools/build-static-state.cjs <daily-catalog/status.json> <out.json>
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
process.env.FOSEJ_VAULT_PASSWORD='static-preview-only';
const [statusFile,out]=process.argv.slice(2);
const {createStore}=require('../community-store.cjs');const {SOURCES}=require('../daily-catalog.cjs');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fosej-static-'));
const s=createStore(dir,{mailTransportFactory:()=>({sendMail:async()=>({accepted:[]})})});
const key=fs.readFileSync(path.join(dir,'최초관리자-설정키.txt'),'utf8').trim();
const o=s.setup({key,name:'FOSEJ 운영자',email:'owner@example.com',password:'Static-preview-'+crypto.randomBytes(8).toString('hex')});
const state=s.read(null);
const runs=JSON.parse(fs.readFileSync(statusFile,'utf8')).runs||[];
const seen=new Set(),products=[];
for(const r of runs)for(const a of r.added||[]){
 let u;try{u=new URL(a.url);}catch{continue;}if(u.protocol!=='https:'||seen.has(a.url))continue;seen.add(a.url);
 const src=SOURCES.find(x=>x.id===a.source)||{name:a.source,url:''};
 products.push({id:crypto.createHash('sha256').update(a.url).digest('hex').slice(0,32),name:String(a.name).slice(0,100),category:src.name+' · 인기 목록',hubDomain:'goods',
  description:r.day+' '+src.name+' 공개 인기 목록에 표시된 순위 '+a.rank+' 상품입니다. 실제 판매량 순위나 현재 재고를 보장하지 않습니다. 가격·옵션·배송비는 판매처에서 확인해 주세요.',
  url:a.url,images:[],status:'approved',ownerId:o.id,created:r.day+'T00:00:00.000Z',revision:1,reviewedAt:'',reviewNote:'',apiVerification:null,autoImport:{day:r.day,source:a.source,sourceUrl:src.url,rank:a.rank}});}
state.products=products.reverse();
state.summary={...state.summary,productCount:products.length};
state.preview={generatedAt:new Date().toISOString(),note:'정적 미리보기 · 실제 회원·잔액·수입이 아닙니다.'};
fs.writeFileSync(out,JSON.stringify(state));
fs.rmSync(dir,{recursive:true,force:true});
console.log('products',products.length,'members',state.members.length,'bytes',fs.statSync(out).size);
