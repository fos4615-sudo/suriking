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

// ---------- 거래 증명 메일 (2026-12-18) ----------
// 매일 한국시간 00:05(하루 마감 직후) --witness 로 실행: 동의한 회원 중 무작위 5명에게 전날 하루치 장부(거래 목록·마감 해시)를 보냅니다. 회원 이름·이메일은 넣지 않습니다.
// Gmail 앱 비밀번호는 "메일발송-설정.command"로 사용자가 직접 넣어 ~/.fosej-backup/smtp.netrc 에만 저장됩니다.
const NETRC=path.join(HOME,'.fosej-backup','smtp.netrc');
const rpc=async(fn,args)=>{const r=await fetch(URL_.endsWith('/x')?URL_.replace(/\/x$/,'/'+fn):URL_+'/rest/v1/rpc/'+fn,{method:'POST',headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(60000)});const t=await r.text();if(!r.ok)throw new Error(fn+' 실패: '+r.status+' '+t.slice(0,160));return JSON.parse(t)};
const b64=s=>Buffer.from(s,'utf8').toString('base64');
const senderOf=()=>{const m=fs.readFileSync(NETRC,'utf8').match(/login\s+(\S+)/);return m?m[1]:''};
function sendMail(to,subject,text){const from=senderOf();const msg=[`From: =?UTF-8?B?${b64('포스이제이몰')}?= <${from}>`,`To: <${to}>`,`Subject: =?UTF-8?B?${b64(subject)}?=`,`Date: ${new Date().toUTCString()}`,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',b64(text).replace(/.{76}/g,'$&\r\n'),''].join('\r\n');
 return new Promise((res,rej)=>{const p=execFile(process.env.FOSEJ_CURL||'/usr/bin/curl',['-sS','--ssl-reqd','--url','smtps://smtp.gmail.com:465','--netrc-file',NETRC,'--mail-from',from,'--mail-rcpt',to,'-T','-'],{timeout:60000},(e,o,er)=>e?rej(new Error((er||e.message).trim().slice(0,160))):res());p.stdin.end(msg);});}
const KIND={signup:'가입 보너스','':'가입 보너스',attendance:'출석','attendance-bonus':'연속출석',review:'상품평',visit:'판매처 이동',redeem:'교환','redeem-refund':'교환 반환','admin-adjust':'관리자 조정'};
function mailBody(name,d){const e=d.dayEnd,rows=d.dayRecords;
const list=rows.length?rows.map(r=>`  #${r.seq}  ${r.time}  ${(r.amount==null?'원장 삭제됨':(KIND[r.kind]??r.kind)).padEnd(6)}  ${r.amount==null?'-':(r.amount>0?'+':'')+Number(r.amount).toLocaleString('ko-KR')+' FJ'}  ${r.hash.slice(0,16)}…`).join('\n'):'  (이날은 새 거래가 없었습니다)';
return `${name}님, 안녕하세요. 포스이제이몰(FOSEJ Mall)입니다.

거래 증명 메일에 참여해 주셔서 고맙습니다. ${d.day} 하루 거래가 한국시간 24시에 마감되어, 무작위로 뽑힌 회원께 그날의 장부를 보내 드립니다.

■ ${d.day} 하루 마감 장부 (한국시간 00:00~24:00)
- 이날 거래 기록: ${rows.length}건
- 마감 시점 장부 전체 기록 수: ${e.seq}건
- 마감 해시(지문): ${e.hash}
- 장부 전체 자체 검증: ${d.verified?'정상':'확인 필요'}

■ 이날 거래 목록 (번호 · 시각 · 종류 · 수량 · 해시 앞부분)
${list}

※ 회원 이름·이메일·메모는 넣지 않았습니다.

■ 이 메일을 보관해 주세요
장부는 기록이 한 줄씩 해시로 이어져 있어서, 지난 기록을 하나라도 고치면 마감 해시가 달라집니다.
여러 회원이 같은 마감 해시를 나눠 갖고 있으면, 운영자라도 지난 기록을 몰래 바꿀 수 없습니다.
확인 방법: https://suriking.kr/#witness 의 날짜별 발송 기록, https://suriking.kr/#security 의 장부 검증 화면과 비교해 보세요.

더 받고 싶지 않으시면 https://suriking.kr/#witness 에서 '참여 해제'를 누르시면 됩니다.

포스이제이몰 운영자 정충길 · fos4615@gmail.com
`;}
async function witness(){
  const yday=new Date(Date.now()+9*3600e3-24*3600e3).toISOString().slice(0,10); // 한국시간 어제(방금 마감된 날)
  if(!fs.existsSync(NETRC)){log(`거래 증명 메일(${yday}): 메일 설정 전이라 보내지 않음 ("메일발송-설정.command" 실행 필요)`);return}
  const token=fs.readFileSync(TOKEN_FILE,'utf8').trim();
  const d=await rpc('fosej_witness_pick',{p_token:token,p_day:yday});
  if(d.alreadySent){log(`거래 증명 메일(${yday}): 이미 보냄`);return}
  const sent=[],failed=[];
  for(const r of d.recipients){try{await sendMail(r.email,`[포스이제이몰] ${yday} 하루 마감 장부`,mailBody(r.name||'회원',d));sent.push(crypto.createHash('sha256').update(r.email.toLowerCase()).digest('hex'))}catch(e){failed.push(e.message)}}
  const note=d.recipients.length?(`거래 ${d.dayRecords.length}건`+(failed.length?` · 실패 ${failed.length}건`:'')):`참여 회원 없음 · 거래 ${d.dayRecords.length}건`;
  await rpc('fosej_witness_record',{p_token:token,p_day:yday,p_hashes:sent,p_seq:d.dayEnd.seq,p_hash:d.dayEnd.hash,p_note:note});
  log(`거래 증명 메일(${yday}): 거래 ${d.dayRecords.length}건 · 참여 ${d.participants}명 중 ${sent.length}명 발송${failed.length?' · 실패 '+failed.length+'건: '+failed[0]:''}`);
  if(failed.length)notify('거래 증명 메일 일부 실패: '+failed[0].slice(0,60));
}
async function testMail(){const from=senderOf();await sendMail(from,'[포스이제이몰] 메일 발송 시험','메일 발송 설정이 정상입니다. 매일 한국시간 24시(하루 마감) 직후 거래 증명 메일이 이 주소에서 발송됩니다.');log('메일 발송 시험: '+from+' 로 보냄');}
if(process.argv.includes('--test-mail')) testMail().catch(e=>{log('메일 발송 시험 실패: '+e.message);process.exitCode=1});
else if(process.argv.includes('--witness')) witness().catch(e=>{log('거래 증명 메일 실패: '+e.message);notify('거래 증명 메일 실패: '+e.message.slice(0,80));process.exitCode=1});
else main().catch(e=>{log('실패: '+e.message);notify('백업 실패: '+e.message.slice(0,80));process.exitCode=1});
