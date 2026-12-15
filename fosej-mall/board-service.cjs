'use strict';
const crypto=require('node:crypto');
const mask=n=>{const t=String(n).trim();return t.slice(0,1)+'*'.repeat(Math.min(2,Math.max(1,t.length-1)));};
function createBoard({getDB,transaction,member,audit,clock}){
 const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
 const text=(s,n)=>{if(typeof s!=='string'||!s.trim()||s.trim().length>n)fail('제목·본문·파일 이름의 길이를 확인해 주세요.');return s.trim();};
 const active=()=>{const db=getDB(),hidden=new Set((db.boardEvents||[]).map(e=>e.postId));return(db.boardPosts||[]).filter(p=>!hidden.has(p.id));};
 function files(input=[]){if(!Array.isArray(input)||input.length>3)fail('파일은 최대 3개까지 첨부할 수 있습니다.');let total=0;return input.map(f=>{const name=text(f.name,120).replace(/[\x00-\x1f\\/]/g,'_'),ext=name.split('.').pop().toLowerCase();if(!['pdf','txt','csv','png','jpg','jpeg','webp'].includes(ext)||typeof f.base64!=='string'||f.base64.length>2800000||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(f.base64))fail('PDF·TXT·CSV·PNG·JPG·WEBP 파일만 첨부할 수 있습니다.');const bytes=Buffer.from(f.base64,'base64');total+=bytes.length;if(!bytes.length||total>2000000)fail('첨부파일 전체 용량은 2MB 이하로 선택해 주세요.');if(ext==='pdf'&&!bytes.subarray(0,5).equals(Buffer.from('%PDF-'))||ext==='png'&&bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||['jpg','jpeg'].includes(ext)&&bytes.subarray(0,3).toString('hex')!=='ffd8ff'||ext==='webp'&&(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP'))fail('파일 형식과 내용이 일치하지 않습니다.');return {id:crypto.randomUUID(),name,size:bytes.length,base64:f.base64};});}
 return {
 list(){const db=getDB();return active().slice().reverse().map(({story,...p})=>({...p,authorName:mask(db.users.find(u=>u.id===p.authorId)?.name||'운영자'),files:p.files.map(({base64,...f})=>f)}));},
 add(user,input){member(user);const requestId=text(input.requestId,100),title=text(input.title,160),body=text(input.body,30000),attachments=files(input.files);return transaction(()=>{const db=getDB();db.boardPosts??=[];const old=db.boardPosts.find(p=>p.authorId===user.id&&p.requestId===requestId);if(old)return {id:old.id};
 const p={id:crypto.randomUUID(),requestId,authorId:user.id,title,body,files:attachments,date:clock().toISOString()};db.boardPosts.push(p);audit(user,'정보공유 게시글 등록',p.id);return {id:p.id};});},
 remove(user,input){member(user);return transaction(()=>{const p=active().find(p=>p.id===input.id);if(!p)fail('게시글을 찾을 수 없습니다.',404);if(p.authorId!==user.id&&user.role!=='owner')fail('작성자 또는 최종 관리자만 삭제할 수 있습니다.',403);const db=getDB();db.boardEvents??=[];db.boardEvents.push({id:crypto.randomUUID(),postId:p.id,actorId:user.id,date:clock().toISOString()});audit(user,'정보공유 게시글 삭제',p.id);return {ok:true};});},
 file(postId,fileId){const f=active().find(p=>p.id===postId)?.files.find(f=>f.id===fileId);if(!f)fail('첨부자료를 찾을 수 없습니다.',404);return f;}
 };
}
module.exports={createBoard};
