// FOSEJ 매일 백업 — suriking.kr(Supabase)에서 지난번 이후 바뀐 부분만 이 노트북에 저장합니다.
// 저장 위치: ~/FOSEJ-Backup  (회원 이메일이 들어 있으니 다른 사람과 공유하지 마세요)
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto'; import {execFile} from 'node:child_process';
const URL_=process.env.FOSEJ_BACKUP_URL||'https://oivbneiiklmqeigfihqb.supabase.co', KEY='sb_publishable_PEIqOVFVKt5pVaZbvD_C5A_VW6CJqPY';
const HOME=process.env.FOSEJ_BACKUP_HOME||os.homedir(), ROOT=path.join(HOME,'FOSEJ-Backup'), STATE=path.join(ROOT,'state'), LOGS=path.join(ROOT,'logs');
const TOKEN_FILE=path.join(HOME,'.fosej-backup','token');
// 상품 목록은 백업하지 않음(언제든 다시 만들 수 있음)
const PK={profiles:'id',product_reviews:'id',board_posts:'id',board_post_revisions:'id',redemptions:'id',app_settings:'key',signup_claims:'email_hash'};
const now=new Date(), kst=new Date(now.getTime()+9*3600e3), ymd=kst.toISOString().slice(0,10), hm=kst.toISOString().slice(11,16).replace(':','');
const mk=d=>fs.mkdirSync(d,{recursive:true,mode:0o700});
const write=(f,s)=>{mk(path.dirname(f));fs.writeFileSync(f,s,{mode:0o600})};
const log=m=>{mk(LOGS);fs.appendFileSync(path.join(LOGS,'backup.log'),`${kst.toISOString().slice(0,19).replace('T',' ')} KST  ${m}\n`,{mode:0o600});console.log(m)};
const notify=m=>execFile('/usr/bin/osascript',['-e',`display notification "${m.replace(/"/g,"'")}" with title "FOSEJ 백업"`],()=>{});
const readJson=(f,d)=>{try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch{return d}};
const stable=v=>JSON.stringify(v,Object.keys(v).sort());
async function main(){
  if(!fs.existsSync(TOKEN_FILE)) throw new Error('백업 키 파일이 없습니다. "백업-설치.command"를 먼저 실행하세요.');
  const token=fs.readFileSync(TOKEN_FILE,'utf8').trim();
  const st=readJson(path.join(STATE,'state.json'),{cursor:{},fileIds:[],lastHash:'',runs:0});
  const prev=readJson(path.join(STATE,'tables.json'),null); const first=!prev;
  let res,body;
  for(let i=0;i<3;i++){ try{ res=await fetch(URL_.endsWith('/x')?URL_:URL_+'/rest/v1/rpc/fosej_backup_export',{method:'POST',headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify({p_token:token,p_cursor:st.cursor}),signal:AbortSignal.timeout(60000)}); body=await res.text(); if(res.ok)break; }catch(e){body=String(e)} await new Promise(r=>setTimeout(r,5000*(i+1))) }
  if(!res||!res.ok) throw new Error('서버 응답 실패: '+(res?res.status:'연결 안 됨')+' '+String(body).slice(0,200));
  const d=JSON.parse(body);
  // 장부 이어짐 확인
  let chainOk=true, last=st.lastHash||'';
  for(const r of d.ledger){ if(last&&r.prev!==last){chainOk=false} last=r.hash }
  // 첨부파일 중복 제거
  const seen=new Set(st.fileIds); const files=d.boardFiles.filter(f=>!seen.has(f.id));
  // 표별 변경분
  const changes={}; let nChanged=0;
  for(const [t,k] of Object.entries(PK)){
    const cur=d.tables[t]||[], old=new Map((prev?.[t]||[]).map(r=>[r[k],stable(r)]));
    const curKeys=new Set(cur.map(r=>r[k]));
    const added=cur.filter(r=>!old.has(r[k])), changed=cur.filter(r=>old.has(r[k])&&old.get(r[k])!==stable(r)), removed=[...old.keys()].filter(x=>!curKeys.has(x));
    if(added.length||changed.length||removed.length){changes[t]={added,changed,removed};nChanged+=added.length+changed.length+removed.length}
  }
  const nNew=d.ledger.length+d.audit.length+d.hits.length+files.length;
  const out={kind:first?'처음(전체)':'변경분',generatedAt:d.generatedAt,cursorIn:d.cursorIn,ledgerChainContinues:chainOk,counts:d.counts,
    newRecords:{ledger:d.ledger,audit:d.audit,siteHits:d.hits,boardFiles:files},tableChanges:first?{note:'처음 백업이라 표 전체를 아래 full 파일에 저장했습니다.'}:changes};
  const y=ymd.slice(0,4);
  if(nNew||nChanged||first){
    const f=path.join(ROOT,'daily',y,`${ymd}_${hm}${first?'_전체':''}.json`); const txt=JSON.stringify(out,null,1); write(f,txt);
    const sha=crypto.createHash('sha256').update(txt).digest('hex');
    const csv=path.join(ROOT,'daily','목록.csv'); if(!fs.existsSync(csv)) write(csv,'날짜,파일,새장부,새감사기록,새방문기록,새첨부,표변경줄,장부이어짐,sha256\n');
    fs.appendFileSync(csv,`${ymd} ${hm},${path.relative(ROOT,f)},${d.ledger.length},${d.audit.length},${d.hits.length},${files.length},${nChanged},${chainOk?'정상':'확인필요'},${sha}\n`);
    log(`저장: ${path.relative(ROOT,f)} · 새 장부 ${d.ledger.length} · 표 변경 ${nChanged}줄 · 새 첨부 ${files.length} · 방문 ${d.hits.length}`);
  } else log('바뀐 내용 없음 · 파일 만들지 않음');
  // 매월 한 번 전체 사본(복구 기준점)
  const full=path.join(ROOT,'full',`${ymd.slice(0,7)}.json`);
  if(!fs.existsSync(full)){ write(full,JSON.stringify({generatedAt:d.generatedAt,counts:d.counts,tables:(({products,...k})=>k)(d.tables)},null,1)); log('이달 전체 사본 저장: '+path.relative(ROOT,full)) }
  if(!chainOk){ log('⚠ 장부 해시가 지난 백업과 이어지지 않습니다. 확인이 필요합니다.'); notify('장부가 지난 백업과 이어지지 않습니다. 확인해 주세요.') }
  // 상태 저장(성공했을 때만 다음 기준점 이동)
  const c={chain:d.ledger.length?d.ledger.at(-1).seq:(st.cursor.chain||0),audit:d.audit.length?d.audit.at(-1).id:(st.cursor.audit||0),hits:d.hits.length?d.hits.at(-1).id:(st.cursor.hits||0),filesSince:d.generatedAt};
  const {products:_p,...keep}=d.tables;write(path.join(STATE,'tables.json'),JSON.stringify(keep));
  write(path.join(STATE,'state.json'),JSON.stringify({cursor:c,fileIds:[...new Set([...st.fileIds,...files.map(f=>f.id)])],lastHash:last,runs:(st.runs||0)+1,lastSuccess:d.generatedAt},null,1));
}
main().catch(e=>{log('실패: '+e.message);notify('백업 실패: '+e.message.slice(0,80));process.exitCode=1});
