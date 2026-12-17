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
  else if(flow==='signup'&&data.session){location.hash='#jf-wallet';window.FOSEJ_SUPA_NOTICE='메일 인증이 끝났습니다. 가입 보너스가 적립되었습니다.';}
 }).catch(()=>{});
 const KO=[[/Invalid login credentials/i,'이메일 또는 비밀번호가 맞지 않습니다.'],[/Email not confirmed/i,'메일 인증을 아직 마치지 않았습니다. 가입할 때 받은 메일의 인증 링크를 눌러 주세요.'],
  [/already registered/i,'이미 등록된 이메일입니다.'],[/Password should be|weak password/i,'비밀번호는 10자 이상으로, 추측하기 어렵게 입력해 주세요.'],[/rate limit|too many|security purposes/i,'요청이 많습니다. 1분쯤 뒤 다시 시도해 주세요.'],
  [/Database error saving new user/i,'가입을 처리하지 못했습니다. 동의 항목과 입력값을 확인해 주세요.'],[/should be different/i,'이전과 다른 비밀번호를 입력해 주세요.'],
  [/session missing|session not found|JWT expired/i,'로그인 상태가 끝났습니다. 다시 로그인하거나, 비밀번호 찾기를 다시 해 주세요.'],[/Failed to fetch|NetworkError|Load failed/i,'회원 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'],
  [/invalid.*email|Unable to validate email/i,'이메일 주소를 확인해 주세요.']];
 const ko=e=>{const m=String(e&&e.message||e||'요청에 실패했습니다.');const hit=KO.find(([re])=>re.test(m));return Error(hit?hit[1]:m);};
 const rpc=async(fn,args)=>{const {data,error}=await sb.rpc(fn,args||{});if(error)throw ko(error);return data;};
 const need=(c,m)=>{if(!c)throw Error(m);};
 const GENERIC='가입된 이메일이라면 비밀번호 재설정 링크를 보냈습니다. 메일함(스팸함 포함)을 확인해 주세요. 링크는 한 번만 쓸 수 있습니다.';
 async function state(){
  await ready;const r=await rpc('fosej_state');const s=structuredClone(window.FOSEJ_STATIC);
  Object.assign(s,{me:r.me,permissions:r.permissions,members:r.members,transfers:r.transfers,signupTier:r.signupTier,rewards:r.rewards,passwordReset:{available:true},visitRewards:r.visitRewards||null,setupNeeded:false});
  if(r.audit)s.audit=r.audit;s.summary={...s.summary,memberCount:r.memberCount,memberCoins:r.memberCoins};return s;
 }
 window.FOSEJ_SUPA_API=async function(route,body){
  try{
   if(route==='state'&&body===undefined)return await state();
   if(route.startsWith('product-reviews?')&&body===undefined)return await rpc('fosej_reviews',{p_product:new URLSearchParams(route.split('?')[1]).get('product')});
   body=body||{};
   switch(route){
    case 'signup':{need(body.consent===true,'이메일 비공개 및 공개 회원 정보 안내에 동의해 주세요.');const name=String(body.name||'').trim();need(name&&name.length<=40,'이름을 40자 이내로 입력해 주세요.');
     need(typeof body.password==='string'&&body.password.length>=10&&body.password.length<=128,'비밀번호는 10~128자로 입력해 주세요.');
     const {data,error}=await sb.auth.signUp({email:String(body.email||'').trim(),password:body.password,options:{data:{name,consent:'true'},emailRedirectTo:base+'?flow=signup'}});if(error)throw ko(error);
     if(data.session)return {ok:true};return {pending:true,message:'인증 메일을 보냈습니다. 메일의 링크를 누르면 가입이 끝나고 가입 보너스가 적립됩니다. 메일이 보이지 않으면 스팸함을 확인해 주세요.'};}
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
    case 'visits':return await rpc('fosej_visit',{p_product:body.id});
    default:throw Error('이 기능은 맥북 운영 서버(관리자 PC)에서만 쓸 수 있습니다.');
   }
  }catch(e){throw (e instanceof Error&&!/^(Auth|Postgrest)/.test(e.name||''))?e:ko(e);}
 };
})();
