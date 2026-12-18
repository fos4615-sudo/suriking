'use strict';
// Policy v4 (2026-11-05) screens: onboarding checklist, attendance, gift card exchange, invite link, admin exchange queue.
const RW_STATUS={requested:'처리 대기',fulfilled:'발송 완료',rejected:'반려 · FJ 반환'};
function rwInviteLink(){return location.origin+'/?ref='+encodeURIComponent(data.me.id)+'#signup';}
function rewardsHomeCard(){if(typeof REWARDS_PAUSED!=='undefined'&&REWARDS_PAUSED)return '';
 if(!data)return '';
 if(!data.me){const t=data.signupTier;return `<section class="panel rw-intro"><div class="eyebrow">WHY JOIN</div><h2>가입하면 이렇게 쌓이고, 이렇게 씁니다</h2><ol class="rw-steps"><li><strong>가입</strong> · ${t?num(Math.floor(t.signup/2)):'-'} FJ 바로 적립</li><li><strong>첫 상품평</strong> · 나머지 ${t?num(t.signup-Math.floor(t.signup/2)):'-'} FJ + 상품평 10 FJ</li><li><strong>매일 출석</strong> · 10 FJ, 7일 연속이면 30 FJ 더</li><li><strong>모바일 상품권으로 교환</strong> · 5,000 FJ부터 (월 예산 범위 안에서)</li></ol><p class="footnote">FJ는 활동 적립 포인트입니다. 화면의 수입 기준가는 참고 지표이며, 상품권 교환은 실제 광고·제휴 수입으로 마련한 월 예산 안에서만 열립니다.</p><a class="button primary" href="#signup">회원가입</a></section>`;}
 if(data.me.role==='owner')return '';
 return rewardsChecklist();
}
function rewardsChecklist(){if(typeof REWARDS_PAUSED!=='undefined'&&REWARDS_PAUSED)return '';
 const r=data.rewards||{},a=r.attendance||{},me=data.me,pending=data.transfers.some(t=>t.userId===me.id&&t.title.startsWith('신규 가입 보너스 2차'));
 const reviewed=pending||data.transfers.some(t=>t.userId===me.id&&t.kind==='review');
 const can=(r.redeem?.enabled)&&me.balance>=(r.redeem?.min||5000);
 const item=(done,title,desc,action='')=>`<li class="${done?'done':''}"><span>${done?'✓':'○'}</span><div><strong>${title}</strong><small>${desc}</small></div>${done?'':action}</li>`;
 return `<section class="panel rw-check"><div class="eyebrow">MY FOSEJ</div><h2>${esc(me.name)}님의 다음 할 일</h2><ul class="rw-list">${item(true,'가입 완료','가입 보상 1차 지급')}${item(reviewed,'첫 상품평 쓰기','가입 보상 나머지 50%가 지급되고, 나를 추천한 회원에게도 추천 보상이 갑니다.','<a class="button" href="#shop">상품 보기</a>')}${item(a.checkedToday,'오늘 출석하기',`10 FJ · 연속 ${num(a.streak||0)}일째 (7일마다 30 FJ 보너스)`,`<button class="button primary" type="button" data-rw="attend">출석</button>`)}${item(false,'상품권으로 교환',r.redeem?.enabled?`5,000 FJ부터 1,000 FJ 단위 · 이번 달 남은 예산 ${num(r.redeem.budgetLeft)}원`:'이번 달 교환은 아직 열리지 않았습니다.',can?'<a class="button" href="#jf-wallet">교환하기</a>':'')}</ul><p class="footnote">이번 달 이용 실적 점수 ${num(data.share?.myScore||0)}점 · 수익 환원은 보유량이 아니라 이 점수로 나눕니다.</p><p class="footnote">친구 초대 링크: <code>${esc(rwInviteLink())}</code> <button class="button" type="button" data-rw="copy-invite">복사</button><br>추천 보상은 초대받은 친구가 첫 상품평을 쓴 뒤 지급되며, 한 달 20명까지입니다.</p></section>`;
}
function rewardsPanel(){if(typeof REWARDS_PAUSED!=='undefined'&&REWARDS_PAUSED)return '';
 if(!data.me)return '';const r=data.rewards||{},d=r.redeem||{};
 const form=d.enabled?`<form id="rw-redeem" class="fields"><div class="field"><label for="rw-amount">교환할 FJ · 1 FJ = 1원 상당 모바일 상품권</label><input id="rw-amount" name="amount" type="number" min="${d.min}" step="${d.unit}" value="${d.min}" required></div><p class="footnote">1인 한 달 ${num(d.userMonthly)} FJ까지 (이번 달 신청 ${num(d.myMonth||0)} FJ) · 이번 달 남은 예산 ${num(d.budgetLeft)}원 · 상품권은 가입 이메일로 보내 드립니다 · 수수료 없음</p><p id="rw-error" class="error"></p><button class="button primary">교환 신청</button></form>`:'<p>이번 달 상품권 교환은 아직 열리지 않았습니다. 최종 관리자가 실제 광고·제휴 수입으로 예산을 마련하면 열립니다.</p>';
 return rewardsChecklist()+`<section class="panel"><h2>상품권 교환</h2>${form}${table(['신청일','FJ','상태','메모'],(r.redemptions||[]).map(x=>[date(x.requestedAt),num(x.amount),RW_STATUS[x.status]||x.status,esc(x.note||'')]),'교환 신청 내역이 없습니다.')}</section>`;
}
function redemptionAdmin(){if(typeof REWARDS_PAUSED!=='undefined'&&REWARDS_PAUSED)return '';return redemptionAdminCore()+(typeof shareAdmin==='function'?shareAdmin():'');}
function redemptionAdminCore(){
 const r=data.rewards||{},d=r.redeem||{},rows=r.adminRedemptions||[];
 return `<section class="panel"><h2>상품권 교환 운영</h2><form id="rw-settings" class="fields"><div class="field"><label for="rw-budget">이번 달 교환 예산 (원)</label><input id="rw-budget" name="monthlyBudget" type="number" min="0" step="1000" value="${d.monthlyBudget||0}"></div><label class="check"><input type="checkbox" name="enabled" ${d.enabled?'checked':''}> 교환 열기</label><label class="check"><input type="checkbox" name="confirmFunded"> 실제 입금된 광고·제휴 수입으로 이 예산을 확보했습니다</label><p class="footnote">이번 달 사용 ${num(d.monthUsed||0)}원 / 남은 예산 ${num(d.budgetLeft||0)}원 · 상품권 구매 비용은 운영비·현금 장부에 지출로 기록해 주세요.</p><p id="rw-settings-error" class="error"></p><button class="button">설정 저장</button></form>${table(['신청일','회원','이메일','FJ','상태','처리'],rows.map(x=>[date(x.requestedAt),esc(x.userName),esc(x.userEmail),num(x.amount),RW_STATUS[x.status]||x.status,x.status==='requested'?`<button class="button primary" type="button" data-rw="fulfill" data-id="${esc(x.id)}">발송 완료</button> <button class="button" type="button" data-rw="reject" data-id="${esc(x.id)}">반려</button>`:esc(x.note||'')]),'교환 신청이 없습니다.')}</section>`;
}
// Invite link: remember ?ref= and preselect the referrer on the signup form.
(()=>{try{const ref=new URLSearchParams(location.search).get('ref');if(ref&&/^[a-f0-9-]{36}$/.test(ref))sessionStorage.setItem('fosej-ref',ref);}catch{}
 const apply=()=>{const sel=document.querySelector('#referrerId');let ref='';try{ref=sessionStorage.getItem('fosej-ref')||'';}catch{}if(sel&&ref&&!sel.value&&[...sel.options].some(o=>o.value===ref))sel.value=ref;};
 document.addEventListener('DOMContentLoaded',()=>{const c=document.querySelector('#content');if(c)new MutationObserver(apply).observe(c,{childList:true});});})();
document.addEventListener('click',async e=>{const b=e.target.closest('[data-rw]');if(!b)return;try{
 if(b.dataset.rw==='attend'){const r=await api('attendance',{});toast(r.amount?`출석 완료 · ${num(r.amount)} FJ 적립`:'오늘은 이미 출석했습니다.');await refresh();}
 else if(b.dataset.rw==='copy-invite'){await navigator.clipboard.writeText(rwInviteLink());toast('초대 링크를 복사했습니다.');}
 else if(b.dataset.rw==='fulfill'||b.dataset.rw==='reject'){const fulfil=b.dataset.rw==='fulfill';modal(fulfil?'상품권 발송 완료 처리':'교환 반려',`<form id="rw-review" class="fields">${field(fulfil?'발송 내역 (예: 편의점 5천원권, 11/06 이메일 발송)':'반려 사유 (FJ는 자동 반환됩니다)','note','text','required maxlength="300"')}<p id="rw-review-error" class="error"></p><button class="button ${fulfil?'primary':'danger'}">${fulfil?'발송 완료':'반려'}</button></form>`);
  $('#rw-review').onsubmit=async ev=>{ev.preventDefault();try{await api('redemptions/review',{id:b.dataset.id,action:fulfil?'fulfill':'reject',note:ev.target.note.value});$('#dialog').close();await refresh();}catch(err){$('#rw-review-error').textContent=err.message;}};}
}catch(err){toast(err.message);}});
document.addEventListener('submit',async e=>{const f=e.target;if(f.id==='rw-redeem'){e.preventDefault();try{const r=await api('redemptions',{amount:Number(f.amount.value),item:'mobile-giftcard'});toast(`${num(r.amount)} FJ 교환을 신청했습니다. 처리되면 이메일로 보내 드립니다.`);await refresh();}catch(err){$('#rw-error').textContent=err.message;}}
 else if(f.id==='rw-settings'){e.preventDefault();try{await api('redemptions/settings',{monthlyBudget:Number(f.monthlyBudget.value),enabled:f.enabled.checked,confirmFunded:f.confirmFunded.checked});toast('교환 설정을 저장했습니다.');await refresh();}catch(err){$('#rw-settings-error').textContent=err.message;}}});
// Policy v4.1/v5: revenue share, owner holdings disclosure.
function shareTransparency(){const s=data.share;if(!s||REWARDS_PAUSED)return '';return `<section class="panel"><h2>수익 환원과 최종 관리자 보유량</h2><div class="stats"><article class="stat"><span>최종 관리자 보유 FJ</span><strong>${num(s.ownerHoldings)} <small>FJ</small></strong><small>상품권 교환·수익 환원 대상 아님</small></article><article class="stat"><span>환원 비율</span><strong>${Math.round(s.rate*100)}%</strong><small>확정 광고·제휴 수입 기준 · 1인 1% 상한</small></article></div>${table(['달','확정 수입','환원 FJ','대상 회원','실행일'],s.shares.map(x=>[esc(x.month),won(x.revenue),num(x.paid)+' FJ',num(x.members)+'명',date(x.date)]),'아직 환원한 달이 없습니다.')}<p class="footnote">점수: 외부 이동 ${s.scoreRule.visit}점 · 상품평 ${s.scoreRule.review}점 · 장부 보관 확인 ${s.scoreRule.witness}점. 보유량이 아니라 이용 실적으로 나눕니다.</p></section>`;}
function shareAdmin(){const s=data.share||{},p=s.preview;
 return ''+
 (p?`<section class="panel"><h2>수익 환원 · ${esc(p.month)}</h2><p>확정 수입 ${won(p.revenue)} × ${Math.round(p.rate*100)}% = 환원 풀 ${num(p.pool)} FJ · 점수 합계 ${num(p.totalScore)}점 · 1인 상한 ${num(p.cap)} FJ</p>${table(['회원','점수','환원 FJ'],p.payouts.map(x=>[esc((data.members.find(m=>m.id===x.userId)||{}).name||x.userId.slice(0,8)),num(x.score),num(x.amount)]),'환원 대상이 없습니다.')}${p.done?'<p class="notice">이 달은 이미 환원했습니다.</p>':(p.paid>0?`<button class="button primary" type="button" data-rw="share-run" data-month="${esc(p.month)}">${num(p.paid)} FJ 환원 실행</button>`:'<p class="footnote">환원할 금액이 없습니다.</p>')}</section>`:'');}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-rw="share-run"]');if(!b)return;try{
 if(b.dataset.rw==='share-run'){if(!confirm(b.dataset.month+' 수익 환원을 실행할까요? 같은 달은 다시 실행할 수 없습니다.'))return;const r=await api('revenue-share/run',{month:b.dataset.month,confirm:true});toast(`${num(r.members)}명에게 ${num(r.paid)} FJ를 환원했습니다.`);}
 await refresh();}catch(err){toast(err.message);}});
