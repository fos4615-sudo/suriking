'use strict';
// 비밀번호 찾기(#forgot)와 메일 링크로 여는 재설정(#reset/<token>) 화면 (2026-12-17).
function forgotPage(){
 const ready=data?.passwordReset?.available;
 return heading('FOSEJ ACCOUNT','비밀번호 찾기','가입할 때 쓴 이메일을 입력하면, 그 메일로 비밀번호 재설정 링크를 보내 드립니다.')+
 `<section class="panel auth-panel">${ready===false?'<div class="notice">운영자가 메일 발송을 아직 설정하지 않아 지금은 비밀번호 찾기를 쓸 수 없습니다. 운영자에게 문의해 주세요.</div>':''}
 <form id="forgot-form" class="fields">${field('가입한 이메일','email','email','required autocomplete="email"')}<p class="error" id="forgot-error"></p><p class="notice" id="forgot-done" hidden></p><button class="button primary" type="submit">재설정 링크 받기</button></form>
 <p class="footnote">링크는 30분 동안 한 번만 쓸 수 있습니다. 메일이 오지 않으면 스팸함을 확인하고, 1분 뒤 다시 요청해 주세요.</p><p class="footnote"><a href="#login">로그인으로 돌아가기</a></p></section>`;
}
function resetPage(token){
 const valid=token==='supabase'||/^[A-Za-z0-9_-]{43}$/.test(token||'');
 return heading('FOSEJ ACCOUNT','비밀번호 재설정','새 비밀번호를 두 번 입력해 주세요.')+
 `<section class="panel auth-panel">${valid?`<form id="reset-form" class="fields" data-token="${esc(token)}">${field('새 비밀번호 · 10자 이상','password','password','required minlength="10" maxlength="128" autocomplete="new-password"')}${field('새 비밀번호 확인','password2','password','required minlength="10" maxlength="128" autocomplete="new-password"')}<p class="error" id="reset-error"></p><button class="button primary" type="submit">비밀번호 바꾸기</button></form>`:'<div class="notice">재설정 링크가 올바르지 않습니다. <a href="#forgot">비밀번호 찾기</a>를 다시 해 주세요.</div>'}
 <p class="footnote">비밀번호를 바꾸면 다른 기기에서 로그인된 상태도 모두 끝납니다.</p></section>`;
}
document.addEventListener('submit',async e=>{
 const f=e.target;if(f.id!=='forgot-form'&&f.id!=='reset-form')return;e.preventDefault();
 const b=f.querySelector('button');b.disabled=true;
 try{
  if(f.id==='forgot-form'){const r=await api('password-reset/request',{email:f.elements.email.value});$('#forgot-error').textContent='';const done=$('#forgot-done');done.textContent=r.message;done.hidden=false;f.elements.email.value='';}
  else{const p1=f.elements.password.value,p2=f.elements.password2.value;if(p1!==p2){$('#reset-error').textContent='두 비밀번호가 같지 않습니다.';return;}
   const r=await api('password-reset/confirm',{token:f.dataset.token,password:p1});history.replaceState(null,'','#login');await refresh(false);location.hash='#login';route();toast(r.message);}
 }catch(err){const el=$(f.id==='forgot-form'?'#forgot-error':'#reset-error');if(el)el.textContent=err.message;}
 finally{b.disabled=false;}
});
