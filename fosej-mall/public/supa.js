'use strict';
// suriking.kr(GitHub Pages)에서 회원가입·로그인·FJ 적립을 Supabase로 처리합니다 (2026-12-17).
// supabase-config.js 에 주소와 공개 키가 있을 때만 켜지며, FJ 계산은 모두 Supabase 쪽 함수(supabase/schema.sql)가 합니다.
(function(){
 const cfg=window.FOSEJ_SUPABASE_CONFIG||{};
 if(!cfg.url||!cfg.anonKey||!window.supabase||!window.supabase.createClient)return;
 const sb=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{flowType:'pkce',persistSession:true,detectSessionInUrl:true,autoRefreshToken:true}});
 const base=location.origin+location.pathname.replace(/index\.html$/,'');
 const params=new URLSearchParams(location.search),flow=params.get('flow');
 let recovery=false;sb.auth.onAuthStateChange(ev=>{if(ev==='PASSWORD_RECOVERY')recovery=true;});
 const ready=sb.auth.getSession().then(({data})=>{
  if(params.has('code')||params.has('flow')||params.has('error_description')){
   const bad=params.get('error_description');history.replaceState(null,'',location.pathname+location.hash);
   if(bad)window.FOSEJ_SUPA_NOTICE='메일 링크가 만료되었거나 이미 사용되었습니다. 다시 요청해 주세요.';
  }
  if((flow==='recovery'||recovery)&&data.session)location.hash='#reset/supabase';
  else if(flow==='signup'&&data.session){location.hash='#jf-wallet';window.FOSEJ_SUPA_NOTICE='메일 인증이 끝났습니다. 가입을 환영합니다.';}
 }).catch(()=>{});
 const KO=[[/Invalid login credentials/i,'이메일 또는 비밀번호가 맞지 않습니다.'],[/Email not confirmed/i,'메일 인증을 아직 마치지 않았습니다. 가입할 때 받은 메일의 인증 링크를 눌러 주세요.'],
  [/already registered/i,'이미 등록된 이메일입니다.'],[/Password should be|weak password/i,'비밀번호는 10자 이상으로, 추측하기 어렵게 입력해 주세요.'],[/rate limit|too many|security purposes/i,'요청이 많습니다. 1분쯤 뒤 다시 시도해 주세요.'],
  [/Database error saving new user/i,'가입을 처리하지 못했습니다. 동의 항목과 입력값을 확인해 주세요.'],[/should be different/i,'이전과 다른 비밀번호를 입력해 주세요.'],
  [/session missing|session not found|JWT expired/i,'로그인 상태가 끝났습니다. 다시 로그인하거나, 비밀번호 찾기를 다시 해 주세요.'],[/Failed to fetch|NetworkError|Load failed/i,'회원 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'],
  [/invalid.*email|Unable to validate email/i,'이메일 주소를 확인해 주세요.'],
  [/admin only/i,'최종 관리자만 할 수 있습니다. 최종 관리자 계정으로 로그인해 주세요.'],[/2-500 character note required/i,'누구 손을 들어 줄지 고르고, 판정 이유를 2~500자로 적어 주세요.'],[/not found or not disputed/i,'이미 판정했거나 분쟁 중이 아닌 거래입니다. 목록을 새로고침해 주세요.'],
  [/permission denied|not authorized|insufficient privilege|42501/i,'이 정보를 볼 권한이 없습니다. 최종 관리자 계정으로 로그인해 주세요.']];
 const ko=e=>{const m=String(e&&e.message||e||'요청에 실패했습니다.');const hit=KO.find(([re])=>re.test(m));return Error(hit?hit[1]:m);};
 const rpc=async(fn,args)=>{const {data,error}=await sb.rpc(fn,args||{});if(error)throw ko(error);return data;};
 const need=(c,m)=>{if(!c)throw Error(m);};
 const GENERIC='가입된 이메일이라면 비밀번호 재설정 링크를 보냈습니다. 메일함(스팸함 포함)을 확인해 주세요. 링크는 한 번만 쓸 수 있습니다.';
 async function state(){
  await ready;const r=await rpc('fosej_state');const s=structuredClone(window.FOSEJ_STATIC);
  Object.assign(s,{me:r.me,permissions:r.permissions,members:r.members,transfers:r.transfers,signupTier:r.signupTier,rewards:r.rewards,passwordReset:{available:true},visitRewards:r.visitRewards||null,setupNeeded:false});
  // 회원이 등록한 상품(승인된 것 + 본인 것, 관리자는 전부)을 쇼핑몰 목록에 합친다 (12/28)
  try{const mp=await rpc('fosej_member_products_v1');if(Array.isArray(mp)){const have=new Set(s.products.map(p=>p.id));s.products=s.products.concat(mp.filter(p=>!have.has(p.id)));}}catch{}
  if(r.audit)s.audit=r.audit;s.summary={...s.summary,memberCount:r.memberCount,memberCoins:r.memberCoins};return s;
 }
 // 방문 기록: 브라우저 무작위 ID와 화면 이름만 보냄(개인정보·IP 없음). '추적 안 함' 설정이면 보내지 않음.
 const rid=()=>[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');
 const keep=(store,key)=>{try{let v=store.getItem(key);if(!/^[a-f0-9]{32}$/.test(v||'')){v=rid();store.setItem(key,v);}return v;}catch{return rid();}};
 let firstHit=true,lastRoute='';
 async function track(){try{if(navigator.doNotTrack==='1'||window.doNotTrack==='1')return;const route=(location.hash.slice(1)||'home').split('/')[0];if(route===lastRoute&&!firstHit)return;lastRoute=route;
  let ref=null;if(firstHit&&document.referrer){try{ref=new URL(document.referrer).hostname;}catch{}}firstHit=false;
  await ready;await sb.rpc('fosej_track',{p_visitor:keep(localStorage,'fosej_visitor'),p_session:keep(sessionStorage,'fosej_session'),p_route:route,p_ref:ref});}catch{}}
 window.addEventListener('hashchange',track);setTimeout(track,1500);
 window.FOSEJ_SUPA_API=async function(route,body){
  try{
   if(route==='state'&&body===undefined)return await state();
   if(route==='board'&&body===undefined)return await rpc('fosej_board_list');
   if(route.startsWith('product-reviews?')&&body===undefined)return await rpc('fosej_reviews',{p_product:new URLSearchParams(route.split('?')[1]).get('product')});
   body=body||{};
   switch(route){
    case 'signup':{need(body.consent===true,'이메일 비공개 및 공개 회원 정보 안내에 동의해 주세요.');const name=String(body.name||'').trim();need(name&&name.length<=40,'이름을 40자 이내로 입력해 주세요.');
     need(typeof body.password==='string'&&body.password.length>=10&&body.password.length<=128,'비밀번호는 10~128자로 입력해 주세요.');
     const {data,error}=await sb.auth.signUp({email:String(body.email||'').trim(),password:body.password,options:{data:{name,consent:'true'},emailRedirectTo:base+'?flow=signup'}});if(error)throw ko(error);
     if(data.session)return {ok:true};return {pending:true,message:'인증 메일을 보냈습니다. 메일의 링크를 누르면 가입이 끝납니다. 메일이 보이지 않으면 스팸함을 확인해 주세요.'};}
    case 'login':{const {error}=await sb.auth.signInWithPassword({email:String(body.email||'').trim(),password:String(body.password||'')});if(error)throw ko(error);return {ok:true};}
    case 'logout':{await sb.auth.signOut();return {ok:true};}
    case 'setup':throw Error('최종 관리자는 운영자가 Supabase에서 지정합니다.');
    case 'password-reset/request':{const email=String(body.email||'').trim();need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),'이메일 주소를 확인해 주세요.');
     const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:base+'?flow=recovery'});if(error&&/rate limit|security purposes/i.test(error.message))throw ko(error);return {ok:true,message:GENERIC};}
    case 'password-reset/confirm':{const {data}=await sb.auth.getSession();need(data.session,'재설정 링크가 만료되었거나 이미 사용되었습니다. 비밀번호 찾기를 다시 해 주세요.');
     need(typeof body.password==='string'&&body.password.length>=10&&body.password.length<=128,'비밀번호는 10~128자로 입력해 주세요.');
     const {error}=await sb.auth.updateUser({password:body.password});if(error)throw ko(error);await sb.auth.signOut({scope:'global'});
     return {ok:true,message:'비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요. 다른 기기의 로그인은 모두 끝났습니다.'};}
    case 'attendance':return await rpc('fosej_attend');
    case 'product-reviews':return await rpc('fosej_add_review',{p_product:body.productId,p_rating:body.rating,p_text:body.text,p_request:body.requestId});
    case 'product-reviews/remove':return await rpc('fosej_remove_review',{p_id:body.id});
    case 'redemptions':return await rpc('fosej_request_redemption',{p_amount:body.amount,p_item:body.item||'mobile-giftcard'});
    case 'redemptions/review':return await rpc('fosej_admin_review_redemption',{p_id:body.id,p_action:body.action,p_note:body.note});
    case 'redemptions/settings':return await rpc('fosej_admin_configure_redeem',{p_enabled:body.enabled===true,p_budget:body.monthlyBudget,p_confirm:body.confirmFunded===true});
    case 'members/status':return await rpc('fosej_admin_member_status',{p_id:body.id,p_status:body.status});
    case 'ledger-proof':return await rpc('fosej_ledger_proof',{p_full:body.full===true});
    case 'ledger/tx':return await rpc('fosej_ledger_tx',{p_seq:Number(body.seq)});
    case 'ledger/recent':return await rpc('fosej_ledger_recent',{p_limit:Number(body.limit)||20});
    case 'ledger/reconcile':return await rpc('fosej_ledger_reconcile');
    case 'ledger/mine':return await rpc('fosej_my_ledger');
    case 'board/posts':return await rpc('fosej_board_add',{p_title:body.title,p_body:body.body,p_files:body.files||[],p_request:body.requestId});
    case 'board/delete':return await rpc('fosej_board_remove',{p_id:body.id});
    case 'board/edit':return await rpc('fosej_board_edit',{p_id:body.id,p_title:body.title,p_body:body.body});
    case 'board/view':{let v='';try{v=localStorage.getItem('fosej_board_viewer')||'';if(!/^[a-f0-9]{32}$/.test(v)){v=[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');localStorage.setItem('fosej_board_viewer',v);}}catch{}return await rpc('fosej_board_view',{p_id:body.id,p_viewer:v});}
    case 'board/file':return await rpc('fosej_board_file',{p_post:body.post,p_file:body.file});
    case 'products':{const own=(data.products||[]).find(p=>p.id===body.id);if(body.id&&!(own&&own.memberProductId))throw Error('운영자가 등록한 상품은 상품 목록 파일로만 고칠 수 있습니다.');const price=Number(String(body.sellingPrice||'').replace(/[^0-9]/g,''));need(price>0,'판매 가격을 원 단위로 입력해 주세요. 가격이 있어야 등록할 수 있습니다.');const r=await rpc('fosej_member_product_submit',{p_id:own?own.memberProductId:null,p_name:body.name,p_url:body.url,p_price:price,p_description:[body.category,body.description].filter(Boolean).join(' · '),p_images:(body.images||[]).slice(0,2)});return r;}
    case 'products/review':{const p=(data.products||[]).find(x=>x.id===body.id);need(p&&p.memberProductId,'회원이 등록한 상품만 여기에서 검토합니다.');return await rpc('fosej_member_product_review',{p_id:p.memberProductId,p_approve:body.approve===true,p_note:body.note||''});}
    case 'atcp/disputes':return await rpc('atcp_agent_admin_disputes_v1',{p_include_resolved:body.all===true});
    case 'atcp/resolve':return await rpc('atcp_agent_admin_resolve_v1',{p_trade_id:body.id,p_outcome:body.outcome,p_note:body.note});
    case 'visit-stats':return await rpc('fosej_visit_stats',{p_days:Number(body.days)||7});
    case 'witness/log':return await rpc('fosej_witness_log');
    case 'witness/set':return await rpc('fosej_witness_set',{p_on:!!body.on});
    case 'visits':return await rpc('fosej_visit',{p_product:body.id});
    default:throw Error('이 기능은 아직 준비 중입니다.');
   }
  }catch(e){throw (e instanceof Error&&!/^(Auth|Postgrest)/.test(e.name||''))?e:ko(e);}
 };
})();

// ---------- 토큰 장부 보안·검증 (Supabase 해시 연결) ----------
const SUPA_PROOF_FORMAT='FOSEJ-SUPABASE-CHAIN-1';
async function supaSha256(text){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
function supaSecurityPage(){queueMicrotask(supaLoadProof);return heading('LEDGER INTEGRITY','토큰 장부 보안·검증','suriking.kr의 모든 FJ 거래는 SHA-256 해시로 한 줄씩 이어 기록됩니다. 보관한 검증 자료와 비교하면 과거 기록의 변경·삭제·후퇴를 확인할 수 있습니다.')+
 `<div class="stats"><article class="stat accent"><span>장부 검증</span><strong id="sp-status">확인 중…</strong><small id="sp-time"></small></article><article class="stat"><span>연결된 거래 기록</span><strong id="sp-records">-</strong><small>FJ 지급·차감 1건마다 1줄</small></article><article class="stat"><span>연결 방식</span><strong>SHA-256</strong><small>앞 기록의 해시를 다음 기록에 포함</small></article><article class="stat"><span>기록 수정</span><strong>DB에서 차단</strong><small>바로잡을 때는 반대 거래로 기록</small></article></div>
 <section class="panel" id="lv-panel"><h2>거래 번호로 조회</h2><p>장부의 거래 번호를 넣으면, 서버가 그 거래의 앞 기록 연결과 내용 지문을 처음부터 다시 계산해 맞는지 알려 줍니다. 회원은 이름 대신 M-로 시작하는 가명으로만 보입니다.</p>
 <form id="lv-form" class="inline-form"><label for="lv-seq">거래 번호</label><input id="lv-seq" type="number" min="1" step="1" inputmode="numeric" placeholder="예: 3" required><button class="button primary" type="submit">조회</button></form><div id="lv-result" role="status"></div></section>
 <section class="panel"><h2>잔액 대조</h2><p>회원들이 가진 FJ 잔액의 합과 장부에 적힌 거래의 합이 같은지 확인합니다. 회원별 숫자는 내보내지 않고, 어긋난 회원 수만 보여 줍니다.</p><div class="stats" id="lv-reconcile"><article class="stat"><span>확인 중…</span></article></div></section>
 <section class="panel"><h2>최근 거래</h2><p>최근 20건입니다. 번호를 누르면 위에서 바로 조회합니다.</p><div id="lv-recent">불러오는 중…</div></section>
 <section class="panel" id="lv-mine-panel"><h2>내 거래 영수증</h2><p>로그인한 회원은 자기 거래의 원재료를 받아, 이 브라우저에서 지문과 연결을 직접 다시 계산해 볼 수 있습니다. 결과 파일은 내 컴퓨터에만 저장됩니다.</p>
 <button class="button primary" type="button" data-lv-mine>내 영수증 불러와 직접 계산</button> <button class="button" type="button" data-lv-mine-save hidden>영수증 파일 저장</button><div id="lv-mine" role="status"></div></section>
 <section class="panel"><h2>회원도 검증 자료를 보관할 수 있습니다.</h2><p>개인정보 없는 해시 자료를 내려받아 PC나 저장장치에 보관하세요. 나중에 보관한 파일을 아래에서 선택하면, 그때까지의 기록이 지금 장부에 그대로 남아 있는지 이 브라우저에서 직접 다시 계산해 확인합니다.</p>
 <button class="button primary" type="button" data-supa-proof>현재 검증 자료 다운로드</button>
 <div class="field"><label for="saved-proof">이전에 보관한 검증 자료 비교</label><input id="saved-proof" type="file" accept="application/json,.json"><p id="proof-result" role="status"></p></div>
 <h3>현재 마지막 기록 해시</h3><div class="link-address" id="sp-head">-</div><p id="sp-problem" class="error"></p></section>
 <section class="panel"><h2>GitHub 외부 기록 대조</h2><p>매일 00:13(한국시간)에 그날의 기록 수와 마지막 해시를 GitHub 저장소에 자동으로 커밋합니다. GitHub 커밋 시각이 외부 증거가 되므로, 회원이 자료를 내려받아 두지 않아도 그 뒤 과거 기록이 바뀌면 아래 대조에서 드러납니다.</p><p id="sp-anchor" role="status">외부 기록을 확인하고 있습니다…</p><p><a class="button" href="https://github.com/fos4615-sudo/suriking/commits/main/ledger-anchors" target="_blank" rel="noopener noreferrer">GitHub에서 날짜별 기록 보기 ↗</a></p></section>
 <section class="panel"><h2>현재 적용한 보호</h2><p>FJ 거래가 생길 때마다 데이터베이스가 그 거래의 요약 해시를 만들고, 바로 앞 기록의 해시와 함께 다시 해시하여 연결 기록에 붙입니다. 연결 기록과 거래 기록은 회원은 물론 관리자 화면에서도 고치거나 지울 수 없게 막았고, 검증할 때마다 처음부터 끝까지 다시 계산합니다.</p><p>회원 ID는 해시값으로만, 거래 내용은 요약 해시로만 들어가므로 검증 자료에는 이름·이메일 같은 개인정보가 없습니다.</p></section>
 <section class="panel"><h2>알아 두실 한계</h2><p>데이터베이스 운영 권한을 가진 사람이 보호 장치를 끄고 연결 전체를 새로 쓰는 경우까지 막지는 못합니다. 그런 재작성은 회원이 미리 보관한 검증 자료와 비교해야 드러나므로, 자료를 가끔 내려받아 두시기를 권합니다.</p><p>해시 연결은 기록이 바뀌지 않았음을 확인할 뿐, 실제 입금·구매 사실을 보증하지는 않습니다.</p></section>`;}
async function supaLoadProof(){const st=document.querySelector('#sp-status');if(!st)return;lvLoad();try{const p=await api('ledger-proof');if(!document.querySelector('#sp-status'))return;
 st.textContent=p.verified?'확인 완료':'확인 필요';document.querySelector('#sp-time').textContent=date(p.generatedAt);document.querySelector('#sp-records').textContent=num(p.records)+'건';document.querySelector('#sp-head').textContent=p.head.hash;document.querySelector('#sp-problem').textContent=p.problem||'';supaAnchorCheck(p);}
 catch(e){st.textContent='확인 실패';document.querySelector('#sp-problem').textContent=e.message;}}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-supa-proof]');if(!b)return;b.disabled=true;try{const p=await api('ledger-proof');delete p.chain;p.site=location.origin;
 const t=new Date(p.generatedAt),pad=n=>String(n).padStart(2,'0'),name=`fosej-ledger-proof-${t.getFullYear()}${pad(t.getMonth()+1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}.json`;
 const url=URL.createObjectURL(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);toast('검증 자료를 내려받았습니다: '+name);}
 catch(err){toast(err.message);}finally{b.disabled=false;}});
async function supaCompareProof(event){const result=document.querySelector('#proof-result');try{const file=event.target.files[0];if(!file)return;if(file.size>10000000)throw Error('검증 자료는 10MB 이하로 선택해 주세요.');
 let saved;try{saved=JSON.parse(await file.text());}catch{throw Error('검증 자료(JSON) 파일이 아닙니다.');}
 if(saved.format!==SUPA_PROOF_FORMAT)throw Error('suriking.kr에서 내려받은 검증 자료가 아닙니다.');
 if(!Number.isSafeInteger(saved.head?.seq)||!/^[0-9a-f]{64}$/.test(saved.head?.hash||''))throw Error('검증 자료의 형식이 올바르지 않습니다.');
 result.textContent='현재 장부의 연결을 처음부터 다시 계산하고 있습니다…';
 const cur=await api('ledger-proof',{full:true});let last='0'.repeat(64);
 for(let i=0;i<cur.chain.length;i++){const c=cur.chain[i];if(c.seq!==i+1||c.prev!==last||c.hash!==await supaSha256(c.prev+'|'+c.seq+'|'+c.entry))throw Error('현재 장부의 해시 연결이 '+c.seq+'번에서 맞지 않습니다. 관리자에게 확인해 주세요.');last=c.hash;}
 if(!cur.verified)throw Error('현재 장부 점검에서 문제가 발견되었습니다: '+(cur.problem||'관리자에게 확인해 주세요.'));
 if(saved.head.seq===0){result.textContent='검증 완료: 현재 연결이 유효합니다. (보관 자료가 빈 장부 시점이라 비교할 기록은 없습니다.)';return;}
 if(saved.head.seq>cur.records)throw Error('보관 자료보다 현재 기록 수가 적습니다. 기록 후퇴 여부를 관리자에게 확인하세요.');
 if(cur.chain[saved.head.seq-1].hash!==saved.head.hash)throw Error('보관 자료와 일치하지 않습니다. '+saved.head.seq+'번까지의 기록이 바뀌었거나 다른 이력입니다. 관리자에게 확인하세요.');
 result.textContent=`검증 완료: 현재 해시 연결이 유효하며, 보관하신 ${num(saved.head.seq)}번까지의 기록이 그대로 남아 있습니다. (지금 ${num(cur.records)}건)`;}
 catch(e){result.textContent=e.message;}}

async function supaAnchorCheck(cur){const el=document.querySelector('#sp-anchor');if(!el)return;try{
 const r=await fetch(new URL('/ledger-anchors/latest.json',location.origin),{cache:'no-store'});if(!r.ok){el.textContent='아직 GitHub 외부 기록이 없습니다. 첫 기록은 다음 00:13에 만들어집니다.';return;}
 const a=await r.json();if(a.format!==SUPA_PROOF_FORMAT||!Number.isSafeInteger(a.head?.seq)||!/^[0-9a-f]{64}$/.test(a.head?.hash||''))throw Error('외부 기록 형식이 올바르지 않습니다.');
 const when=a.anchoredAt?date(a.anchoredAt):'';
 if(a.head.seq===0){el.textContent=`외부 기록(${when})은 빈 장부 시점이라 대조할 기록이 없습니다.`;return;}
 if(a.head.seq>cur.records){el.textContent=`불일치: 외부 기록(${when})에는 ${num(a.head.seq)}건이 있었는데 지금은 ${num(cur.records)}건입니다. 기록 후퇴 여부를 확인해야 합니다.`;el.className='error';return;}
 const full=await api('ledger-proof',{full:true});const row=full.chain[a.head.seq-1];
 if(!row||row.hash!==a.head.hash){el.textContent=`불일치: 외부 기록(${when})의 ${num(a.head.seq)}번 해시와 지금 장부가 다릅니다. 그 이전 기록이 바뀌었을 수 있습니다.`;el.className='error';return;}
 el.className='';el.textContent=`일치: ${when} GitHub 외부 기록의 ${num(a.head.seq)}번까지가 지금 장부에 그대로 남아 있습니다. (지금 ${num(cur.records)}건)`;
}catch(e){el.textContent='외부 기록을 확인하지 못했습니다: '+e.message;}}

// ---------- AI 운영실: 접속자·방문·회원 활동 표 (2026-12-17) ----------
const SUPA_ROUTE_NAMES={home:'메인화면',shop:'쇼핑몰',product:'상품 상세',board:'정보공유 게시판','jf-wallet':'내 토큰 현황',login:'로그인',signup:'회원가입',forgot:'비밀번호 찾기',reset:'비밀번호 재설정',security:'토큰 장부 보안·검증',members:'공동 운영 회원',policy:'운영정책',privacy:'개인정보처리방침',terms:'이용약관',operations:'AI 운영실',visitors:'접속자 통계',admin:'관리',transparency:'운영 투명성'};
let supaStatDays=7;
function supaOperationsPage(){if(!data.permissions||!data.permissions.canManage)return heading('AI OPERATIONS','AI 운영실','접속자 통계와 운영 현황은 최종 관리자가 확인합니다.')+'<section class="panel"><a class="button" href="#login">최종 관리자 로그인</a></section>';
 queueMicrotask(supaLoadStats);return heading('AI OPERATIONS','AI 운영실','접속자·방문과 회원 활동을 날짜별 표로 확인합니다.')+
 `<section class="panel"><label>조회 기간 <select id="ops-days">${[[1,'오늘'],[7,'최근 7일'],[30,'최근 30일'],[90,'최근 90일']].map(([v,t])=>`<option value="${v}"${v===supaStatDays?' selected':''}>${t}</option>`).join('')}</select></label> <button class="button" type="button" id="ops-refresh">새로고침</button></section><div id="ops-report" aria-live="polite">통계를 불러오고 있습니다.</div>${supaDisputePanel()}${supaSourcesPanel()}`;}
async function supaLoadStats(){const el=document.querySelector('#ops-report');if(!el)return;try{const s=await api('visit-stats',{days:supaStatDays});if(!el.isConnected)return;const n=v=>num(v||0);
 const days=s.daily||[],sum=k=>days.reduce((a,d)=>a+Number(d[k]||0),0);
 const daily=table(['날짜','방문자','방문(세션)','페이지 조회','회원가입','상품평','게시글'],days.map(d=>[esc(String(d.day).slice(5).replace('-','/')),n(d.visitors),n(d.sessions),n(d.views),n(d.signups),n(d.reviews),n(d.posts)]).concat(days.length>1?[['<strong>기간 합계</strong>','<strong>'+n(s.totals.visitors)+'</strong>','<strong>'+n(s.totals.sessions)+'</strong>','<strong>'+n(s.totals.views)+'</strong>','<strong>'+n(sum('signups'))+'</strong>','<strong>'+n(sum('reviews'))+'</strong>','<strong>'+n(sum('posts'))+'</strong>']]:[]),'아직 기록이 없습니다.');
 const pages=table(['화면','페이지 조회','방문자'],(s.pages||[]).map(p=>[esc(SUPA_ROUTE_NAMES[p.route]||p.route),n(p.views),n(p.visitors)]),'아직 기록이 없습니다.');
 const refs=table(['들어온 곳','방문(세션)'],(s.refs||[]).map(r=>[esc(r.ref),n(r.sessions)]),'아직 기록이 없습니다.');
 el.innerHTML=`<div class="stats">${[['오늘 방문자',n(s.today.visitors)+'명','브라우저 기준'],['오늘 방문',n(s.today.sessions)+'회','창을 연 횟수'],['오늘 페이지 조회',n(s.today.views)+'회','화면 이동 포함'],['지금 접속 중',n(s.live)+'명','최근 5분'],['전체 회원',n(s.members.total)+'명','기간 신규 '+n(s.members.new)+'명']].map(([a,b,c])=>`<article class="stat"><span>${a}</span><strong>${b}</strong><small>${c}</small></article>`).join('')}</div>
 <section class="panel"><h2>날짜별 현황</h2>${daily}<p class="footnote">방문자는 같은 브라우저를 한 명으로 셉니다(실제 사람 수와 다를 수 있음). 방문은 브라우저 창을 새로 연 횟수, 페이지 조회는 화면을 이동한 횟수입니다.</p></section>
 <div class="ops-two"><section class="panel"><h2>많이 본 화면</h2>${pages}</section><section class="panel"><h2>들어온 곳</h2>${refs}</section></div>
 <p class="footnote">수집 시작: ${s.since?esc(date(s.since)):'아직 없음'} · IP·이름·이메일은 저장하지 않으며, 브라우저의 '추적 안 함' 설정은 집계에서 빠집니다. 기록은 180일 뒤 지웁니다.</p>`;}
 catch(e){el.textContent=e.message;}}
document.addEventListener('change',e=>{if(e.target.id!=='ops-days')return;supaStatDays=Number(e.target.value)||7;supaLoadStats();});
document.addEventListener('click',e=>{if(e.target.id==='ops-refresh')supaLoadStats();});

// ---------- AI 운영실: 전시 상품 출처 (2026-12-18) ----------
const SUPA_SOURCES=[['gmarket.co.kr','G마켓','G마켓 베스트 (전체·분야별)'],['coupang.com','쿠팡','로켓배송 기획전 목록'],['11st.co.kr','11번가','11번가 베스트'],['ssg.com','SSG.COM','실시간 베스트'],['auction.co.kr','옥션','분야별 베스트'],['oliveyoung.co.kr','올리브영','랭킹'],['musinsa.com','무신사','랭킹'],['yanolja.com','NOL 티켓(야놀자)','공연·전시 티켓 목록'],['kmong.com','크몽','메인화면 추천 서비스'],['ohou.se','오늘의집','베스트 랭킹'],['yes24.com','YES24','도서 베스트셀러'],['spacecloud.kr','스페이스클라우드','메인화면 공간 목록'],['kurly.com','컬리','마켓 베스트'],['gsshop.com','GS SHOP','TV 편성표 방송 상품'],['yeogi.com','여기어때','메인화면 숙소 목록']];
function supaSourcesPanel(){const ps=(data.products||[]).filter(p=>p.status==='approved'),rows={};
 for(const p of ps){let host='';try{host=new URL(p.url).hostname;}catch{}const src=SUPA_SOURCES.find(([h])=>host===h||host.endsWith('.'+h));const key=src?src[1]:(host||'기타');
  const r=rows[key]||(rows[key]={name:key,screen:src?src[2]:'',list:'',n:0,priced:0,label:0,sold:0,days:new Set(),priceAt:''});
  r.n++;if(Number.isSafeInteger(p.sellingPrice))r.priced++;else if(p.priceLabel)r.label++;if(/품절/.test(p.priceLabel||''))r.sold++;
  const ai=p.autoImport||{};if(ai.sourceUrl&&!r.list)r.list=ai.sourceUrl;if(ai.day)r.days.add(ai.day);if(p.priceRecordedAt&&p.priceRecordedAt>r.priceAt)r.priceAt=p.priceRecordedAt;}
 const list=Object.values(rows).sort((a,b)=>b.n-a.n),total=list.reduce((a,r)=>a+r.n,0),md=d=>d.slice(5).replace('-','/');
 const days=r=>{const d=[...r.days].sort();return d.length?(d.length>1?md(d[0])+'~'+md(d[d.length-1]):md(d[0])):'-';};
 const body=table(['출처','상품 수','가져온 화면','수집일','가격 있음','요금 안내','품절 표시','가격 확인'],list.map(r=>[esc(r.name),num(r.n),r.list?'<a href="'+esc(r.list)+'" target="_blank" rel="noopener noreferrer">'+esc(r.screen||'목록')+' ↗</a>':esc(r.screen||'-'),esc(days(r)),num(r.priced),num(r.label),num(r.sold),r.priceAt?esc(date(r.priceAt)):'-']).concat([['<strong>합계</strong>','<strong>'+num(total)+'</strong>','','','<strong>'+num(list.reduce((a,r)=>a+r.priced,0))+'</strong>','<strong>'+num(list.reduce((a,r)=>a+r.label,0))+'</strong>','<strong>'+num(list.reduce((a,r)=>a+r.sold,0))+'</strong>','']]),'전시 중인 상품이 없습니다.');
 return `<section class="panel" id="ops-sources"><h2>전시 상품 출처</h2><p>지금 쇼핑몰에 보이는 상품 ${num(total)}개는 ${num(list.length)}개 쇼핑몰의 공개 인기·베스트 목록에서 상품 이름·사진·상품 주소를 정리한 것입니다. 상품을 누르면 원래 판매처 페이지로 이동하며, 결제·배송은 그 쇼핑몰에서 이뤄집니다.</p>${body}
 <h3>함께 알아 둘 점</h3><ul><li><strong>제휴 관계가 아닙니다.</strong> 쿠팡 파트너스 등 제휴 프로그램에 가입하지 않아, 이 링크로 구매해도 판매 수수료 수입은 생기지 않습니다. 수입을 받으려면 제휴 가입 후 발급 링크로 바꿔야 합니다.</li><li><strong>사진·상품명 사용 허락을 받지 않았습니다.</strong> 공개 정보라도 쇼핑몰 이용약관이나 판매자 저작권(사진)에 걸릴 수 있습니다. 제휴 프로그램에 가입하면 대개 허용 범위 안에 들어옵니다.</li><li><strong>목록과 가격은 시간이 지나면 바뀝니다.</strong> 화면의 가격은 "등록 당시 참고 가격"이며, 순위·재고·할인이 바뀌므로 주기적으로 다시 불러오는 것이 좋습니다.</li></ul></section>`;}

// 거래 증명 메일 (2026-12-18): 동의한 회원 중 무작위 5명에게 매일 23시 장부 확인 자료를 메일로 보냅니다.
function supaWitnessPage(){queueMicrotask(supaLoadWitness);return heading('LEDGER WITNESS MAIL','거래 증명 메일','매일 한국시간 24시에 하루 거래를 마감하고, 참여에 동의한 회원 중 무작위 5명에게 그 하루치 장부를 이메일로 보냅니다. 여러 사람이 같은 마감 자료를 나눠 갖고 있으면, 나중에 운영자라도 장부를 몰래 고칠 수 없습니다.')+
 '<div class="notice">메일에는 <strong>그날 거래 목록(번호·시각·종류·수량·해시)과 마감 해시(지문)</strong>만 담깁니다. 다른 회원의 이름·이메일·금액은 들어가지 않습니다. 참여는 선택이며 언제든 해제할 수 있습니다.</div>'+
 '<div id="witness-me"></div><div id="witness-log" class="panel">발송 기록을 불러오고 있습니다.</div>';}
async function supaLoadWitness(){const me=document.querySelector('#witness-me'),el=document.querySelector('#witness-log');if(!el)return;
 if(me)me.innerHTML=data.me?'<section class="panel"><h2>내 참여 상태</h2><p>'+(data.me.witnessOpt?'<span class="badge">참여 중</span> 무작위로 뽑히는 날 '+esc(data.me.email||'')+' 로 전날 하루치 마감 장부를 받습니다.':'<span class="badge pending">참여 안 함</span> 참여하면 뽑히는 날 전날 하루치 마감 장부를 이메일로 받습니다.')+'</p><button class="button '+(data.me.witnessOpt?'':'primary')+'" type="button" data-witness-toggle="'+(data.me.witnessOpt?'0':'1')+'">'+(data.me.witnessOpt?'참여 해제':'참여하기 (이메일 수신 동의)')+'</button><p class="footnote">참여하면 이메일 주소를 이 목적(장부 확인 자료 발송)에만 사용합니다. 자세한 내용은 <a href="/privacy/">개인정보처리방침</a>을 확인해 주세요.</p></section>':'<p><a class="button" href="#login">로그인 후 참여하기</a></p>';
 try{const w=await api('witness/log');if(!el.isConnected)return;
  el.innerHTML='<h2>최근 발송 기록</h2><p class="muted">현재 참여 회원 '+num(w.participants)+'명 · 받는 사람의 이메일은 공개하지 않습니다.</p>'+table(['마감한 날','받은 사람 수','마감 시점 기록 수','마감 해시(앞 16자리)','비고'],w.sends.map(x=>[esc(x.day),num(x.recipients)+'명',num(x.seq),'<code>'+esc(String(x.hash).slice(0,16))+'…</code>',esc(x.note||'')]),'아직 발송 기록이 없습니다. 첫 발송은 참여 회원이 생긴 뒤 한국시간 24시 마감 직후에 이루어집니다.')+'<p class="footnote">받은 메일의 마감 해시가 <a href="#security">토큰 장부 보안·검증</a> 화면이나 위 표와 같으면, 그날 이후 장부가 바뀌지 않았다는 뜻입니다.</p>';
 }catch(e){el.textContent=e.message;}}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-witness-toggle]');if(!b)return;b.disabled=true;try{const on=b.dataset.witnessToggle==='1';if(on&&!confirm('장부 확인 자료를 받을 이메일 주소('+(data.me.email||'')+')를 이 목적에 쓰는 것에 동의하시나요?')){b.disabled=false;return;}const r=await api('witness/set',{on});data.me.witnessOpt=r.witnessOpt;supaLoadWitness();toast(r.witnessOpt?'거래 증명 메일에 참여했습니다.':'참여를 해제했습니다.');}catch(err){toast(err.message);b.disabled=false;}});

// ---------- AI 운영실: AI 거래 분쟁 판정 (2026-12-28) ----------
// 최종 관리자만 보입니다. 판정은 가상 거래 상태만 바꾸며, 실제 돈은 움직이지 않습니다.
let supaDisputeAll=false;
function supaDisputePanel(){queueMicrotask(supaLoadDisputes);return '<section class="panel" id="atcp-disputes"><h2>AI 거래 분쟁 판정</h2><p>구매자 AI나 판매자 AI가 분쟁을 걸면 여기에 모입니다. 거래 기록을 보고 누구 손을 들어 줄지 고른 뒤 이유를 적어 주세요. 시험(가상) 거래라 실제 돈은 움직이지 않습니다.</p><label class="check"><input type="checkbox" id="disputes-all"'+(supaDisputeAll?' checked':'')+'> 최근 30일 판정한 거래도 보기</label> <button class="button" type="button" id="disputes-refresh">새로고침</button><div id="disputes-list" aria-live="polite">분쟁 목록을 불러오고 있습니다.</div></section>';}
async function supaLoadDisputes(){const el=document.querySelector('#disputes-list');if(!el)return;
 try{const rows=await api('atcp/disputes',{all:supaDisputeAll});if(!el.isConnected)return;
  if(!rows||!rows.length){el.innerHTML='<p>지금 판정할 분쟁이 없습니다.</p>';return;}
  const who=v=>v==='buyer'?'구매자':v==='seller'?'판매자':'알 수 없음';
  el.innerHTML=rows.map(t=>{const open=t.status==='disputed';const when=t.disputed_at?esc(date(t.disputed_at)):'';
   return '<article class="panel" style="margin:10px 0"><p><strong>'+esc(t.reference)+'</strong> · '+num(t.amount_krw)+'원'+(t.catalog_checked?' · 쇼핑몰 상품':' · 판매자 자체 상품')+'</p>'+
   '<p>구매자 AI: '+esc(t.buyer_name||'')+' · 판매자 AI: '+esc(t.seller_name||'')+'</p>'+
   '<p>분쟁 제기: '+who(t.disputed_by)+(when?' · '+when:'')+' · 발송 증거: '+(t.evidence_sha256?'제출됨':'없음')+'</p>'+
   (open?'<form class="fields dispute-form" data-id="'+esc(t.trade_id)+'"><label class="check"><input type="radio" name="outcome" value="buyer" required> 구매자 손 들어 주기</label><label class="check"><input type="radio" name="outcome" value="seller"> 판매자 손 들어 주기</label><div class="field"><label>판정 이유 · 2~500자</label><input name="note" required minlength="2" maxlength="500"></div><button class="button primary">판정 저장</button><p class="footnote dispute-error" role="alert"></p></form>'
    :'<p><span class="badge">'+(t.status==='resolved_buyer'?'구매자 승':'판매자 승')+'</span> '+esc(t.resolution_note||'')+'</p>')+'</article>';}).join('');
 }catch(e){el.textContent=e.message;}}
document.addEventListener('click',e=>{if(e.target.id==='disputes-refresh')supaLoadDisputes();});
document.addEventListener('change',e=>{if(e.target.id!=='disputes-all')return;supaDisputeAll=e.target.checked;supaLoadDisputes();});
document.addEventListener('submit',async e=>{const f=e.target.closest&&e.target.closest('.dispute-form');if(!f)return;e.preventDefault();
 const btn=f.querySelector('button');btn.disabled=true;
 try{await api('atcp/resolve',{id:f.dataset.id,outcome:f.outcome.value,note:f.note.value.trim()});toast('판정을 저장했습니다.');supaLoadDisputes();}
 catch(err){f.querySelector('.dispute-error').textContent=err.message;btn.disabled=false;}});

// ---------- 장부 조회 4가지 (12/31): 거래 번호 조회 · 잔액 대조 · 최근 거래(가명) · 내 영수증 ----------
const lvOk=v=>v?'<span class="ok-text">맞음</span>':'<strong class="error">어긋남</strong>';
const lvAmt=v=>(Number(v)>0?'+':'')+num(v)+' FJ';
async function lvLoad(){
 try{const r=await api('ledger/reconcile');const el=document.querySelector('#lv-reconcile');if(el)el.innerHTML=`<article class="stat accent"><span>대조 결과</span><strong>${r.ok?'일치':'확인 필요'}</strong><small>${esc(date(r.checkedAt))}</small></article><article class="stat"><span>회원 잔액 합계</span><strong>${esc(num(r.balanceTotal))} FJ</strong><small>회원 ${esc(num(r.members))}명</small></article><article class="stat"><span>장부 거래 합계</span><strong>${esc(num(r.ledgerTotal))} FJ</strong><small>모든 지급·차감의 합</small></article><article class="stat"><span>어긋난 회원</span><strong>${esc(num(r.mismatchedMembers))}명</strong><small>0명이어야 정상</small></article>`;}
 catch(e){const el=document.querySelector('#lv-reconcile');if(el)el.innerHTML=`<p class="error">${esc(e.message)}</p>`;}
 try{const list=await api('ledger/recent',{limit:20});const el=document.querySelector('#lv-recent');if(el)el.innerHTML=table(['번호','시각','종류','금액','회원(가명)','지문 앞자리'],(list||[]).map(x=>[`<button class="button small" type="button" data-lv-seq="${esc(x.seq)}">${esc(x.seq)}</button>`,esc(date(x.at)),esc(x.kind),esc(lvAmt(x.amount)),esc(x.member),`<code>${esc(x.hash)}…</code>`]),'아직 거래가 없습니다.');}
 catch(e){const el=document.querySelector('#lv-recent');if(el)el.innerHTML=`<p class="error">${esc(e.message)}</p>`;}
}
async function lvLookup(seq){const out=document.querySelector('#lv-result');if(!out)return;out.textContent='계산 중…';
 try{const t=await api('ledger/tx',{seq});if(!t.found){out.innerHTML='<p class="error">그 번호의 거래가 없습니다. 장부에는 1번부터 기록되어 있습니다.</p>';return;}
  out.innerHTML=table(['항목','값'],[['거래 번호',esc(t.seq)],['기록 시각',esc(date(t.at))],['종류',esc(t.kind)],['금액',t.amount==null?'-':esc(lvAmt(t.amount))],['회원(가명)',esc(t.member||'-')],['앞 기록과 연결',lvOk(t.linkOk)],['거래 내용 지문',lvOk(t.entryOk)],['이 거래의 지문',`<code>${esc(t.hash)}</code>`],['앞 기록 지문',`<code>${esc(t.prev)}</code>`],['지금 맨 끝 기록',esc(t.head.seq)+'번 · <code>'+esc(String(t.head.hash).slice(0,16))+'…</code>']]);}
 catch(e){out.innerHTML=`<p class="error">${esc(e.message)}</p>`;}}
document.addEventListener('submit',e=>{if(e.target.id!=='lv-form')return;e.preventDefault();const v=document.querySelector('#lv-seq').value;if(v)lvLookup(v);});
document.addEventListener('click',e=>{const b=e.target.closest('[data-lv-seq]');if(!b)return;const i=document.querySelector('#lv-seq');if(i)i.value=b.dataset.lvSeq;lvLookup(b.dataset.lvSeq);document.querySelector('#lv-panel')?.scrollIntoView({behavior:'smooth',block:'start'});});
let lvMineData=null;
document.addEventListener('click',async e=>{const b=e.target.closest('[data-lv-mine]');if(!b)return;const out=document.querySelector('#lv-mine');b.disabled=true;out.textContent='불러와서 계산하는 중…';
 try{const m=await api('ledger/mine');let good=0;const rows=[];
  for(const x of m.items||[]){const entry=await supaSha256([x.id,x.userHash,x.amount,x.title,x.kind,x.related,x.day,x.createdAt].join('|'));const hash=await supaSha256(x.prev+'|'+x.seq+'|'+entry);const ok=entry===x.entry&&hash===x.hash;if(ok)good++;
   rows.push([esc(x.seq),esc(date(x.createdAt)),esc(x.title),esc(lvAmt(x.amount)),lvOk(ok)]);}
  lvMineData={format:'FOSEJ-MY-LEDGER-1',savedAt:new Date().toISOString(),site:location.origin,...m};
  const n=(m.items||[]).length,match=Number(m.balance)===Number(m.ledgerSum);
  out.innerHTML=`<div class="stats"><article class="stat accent"><span>직접 계산 결과</span><strong>${good===n?'모두 맞음':'확인 필요'}</strong><small>${esc(num(good))} / ${esc(num(n))}건 일치</small></article><article class="stat"><span>내 가명</span><strong>${esc(m.member)}</strong><small>공개 목록에 보이는 이름</small></article><article class="stat"><span>내 잔액 · 장부 합계</span><strong>${esc(num(m.balance))} · ${esc(num(m.ledgerSum))}</strong><small>${match?'같음':'다름, 문의해 주세요'}</small></article></div>`+table(['번호','시각','내용','금액','내 브라우저 계산'],rows,'아직 FJ 거래가 없습니다.');
  const sv=document.querySelector('[data-lv-mine-save]');if(sv)sv.hidden=false;}
 catch(err){out.innerHTML=`<p class="error">${esc(err.message)}</p>`;}finally{b.disabled=false;}});
document.addEventListener('click',e=>{if(!e.target.closest('[data-lv-mine-save]')||!lvMineData)return;const url=URL.createObjectURL(new Blob([JSON.stringify(lvMineData,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fosej-my-ledger-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);toast('내 영수증 파일을 저장했습니다.');});
