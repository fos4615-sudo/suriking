'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function createBoardViews(directory,clock=()=>Date.now()){
 fs.mkdirSync(directory,{recursive:true});
 const file=path.join(directory,'board-views.json');
 let state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{counts:{},seen:{}};
 if(!state.counts||!state.seen)throw Error('게시판 조회수 저장 파일을 확인해 주세요.');
 const count=id=>Object.hasOwn(state.counts,id)?state.counts[id]:0;
 return {count,record(id,viewer){
  const now=clock(),key=crypto.createHash('sha256').update(id+'|'+viewer).digest('hex');
  if(state.seen[key]>now-1800000)return {views:count(id),counted:false};
  const next={counts:{...state.counts,[id]:count(id)+1},seen:Object.fromEntries(Object.entries(state.seen).filter(([,time])=>time>now-1800000))};
  if(Object.keys(next.seen).length>=50000)throw Object.assign(Error('잠시 후 다시 조회해 주세요.'),{status:429});
  next.seen[key]=now;
  const temp=file+'.tmp';fs.writeFileSync(temp,JSON.stringify(next));fs.renameSync(temp,file);state=next;
  return {views:count(id),counted:true};
 }};
}
module.exports={createBoardViews};
