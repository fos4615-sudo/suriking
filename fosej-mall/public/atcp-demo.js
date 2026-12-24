'use strict';
// ATCP 가상 거래 체험. 방문자 브라우저 안에서만 돌고, 서버로 아무것도 보내지 않으며 저장도 하지 않습니다.
// 실제 돈, 실제 주문, 개인정보는 전혀 쓰지 않습니다.
(function () {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SCENARIOS = {
    normal: '정상 거래',
    fake: '판매자가 가짜로 판매완료를 보낸 경우',
    dispute: '구매자 AI가 분쟁을 건 경우'
  };
  const MANDATE = { perOrder: 50000, item: '배수구 청소 클리너 6개입', price: 12000 };
  let st = { scenario: 'normal', step: 0, rows: [], done: false, prev: '0'.repeat(16) };

  // 장부 한 줄의 해시. 앞 줄 해시를 이어 붙여 사슬을 만든다(체험용 간이 해시).
  function hash(text) {
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; }
    return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'));
  }
  function add(time, who, what, state) {
    const h = hash(st.prev + time + who + what + state);
    st.rows.push({ time, who, what, state, hash: h });
    st.prev = h;
  }

  const COMMON = [
    () => add('0일 00:00:10', '구매자 AI', `주문: ${MANDATE.item} ${MANDATE.price.toLocaleString('ko-KR')}원. 위임장 1회 한도 ${MANDATE.perOrder.toLocaleString('ko-KR')}원 이내 확인`, '주문 접수'),
    () => add('0일 00:00:11', 'PG 에스크로(가상)', '가상 결제 완료. ATCP는 돈을 맡지 않음', '결제 확인'),
    () => add('0일 00:00:12', '판매자 AI', '판매접수(ACCEPTED). ATCP가 에스크로 결제 확인', '판매접수'),
    () => add('0일 01:00:00', '판매자 AI', '발송(SHIPPED): 택배사·송장번호 등록, PG에 배송등록', '배송 중'),
    () => add('1일 00:00:00', '판매자 AI', '판매완료(DELIVERED) 메시지 전송', '완료 보고')
  ];
  const ENDINGS = {
    normal: [
      () => add('1일 00:00:01', 'ATCP', '택배사 기록 조회: 배송완료 → 판매자 메시지와 일치', '배송 확인'),
      () => add('1일 00:00:03', '구매자 AI', '위임장 규칙대로 자동 구매확정(CONFIRM)', '구매확정'),
      () => add('3일 00:00:03', 'PG 에스크로(가상)', 'PG 정산일(가정 D+2)에 판매자에게 지급', '정산 완료'),
      () => add('3일 00:00:04', 'ATCP', '판매자 AI와 구매자 AI에 거래 완료 통보, 장부에 기록', '거래 완료')
    ],
    fake: [
      () => add('1일 00:00:01', 'ATCP', '택배사 기록 조회: 아직 배송 중 → 판매자 메시지와 다름', '보류'),
      () => add('1일 00:00:02', 'ATCP', '구매자 AI 확정을 막고 양쪽에 보류를 알림. 돈은 나가지 않음', '보류'),
      () => add('8일 00:00:00', 'ATCP', '배송 기한이 지나도 택배 기록 없음 → 환불 필요 표시', '환불 필요'),
      () => add('8일 00:10:00', '운영자(사람)', '환불 승인 → PG 취소(가상)', '환불 완료')
    ],
    dispute: [
      () => add('1일 00:00:01', 'ATCP', '택배사 기록 조회: 배송완료 → 판매자 메시지와 일치', '배송 확인'),
      () => add('1일 00:20:00', '구매자 AI', '분쟁(DISPUTE): "포장 파손" 사진 제출', '분쟁'),
      () => add('1일 00:20:01', 'ATCP', 'PG에 구매거절을 알려 자동확정과 정산을 멈춤', '정산 멈춤'),
      () => add('2일 10:00:00', '운영자(사람)', '양쪽 자료를 보고 결정(체험에서는 환불) → PG 취소(가상)', '환불 완료')
    ]
  };
  const steps = () => COMMON.concat(ENDINGS[st.scenario]);

  function reset(scenario) { st = { scenario: scenario || st.scenario, step: 0, rows: [], done: false, prev: '0'.repeat(16) }; }
  function next() {
    const s = steps(); if (st.step < s.length) { s[st.step](); st.step++; } st.done = st.step >= s.length;
    if (st.done && !st.recorded && typeof window.atcpRecordDemoTrade === 'function') {
      st.recorded = true; // 끝난 체험은 아래 게시판에 시험용으로 한 줄 남긴다(이 브라우저 안에서만)
      window.atcpRecordDemoTrade({ scenario: SCENARIOS[st.scenario], result: st.rows[st.rows.length - 1].state, hash: st.prev });
    }
  }

  function body() {
    const s = steps();
    const radios = Object.entries(SCENARIOS).map(([k, v]) => `<label class="check" style="margin-right:14px"><input type="radio" name="atcp-demo-scenario" value="${k}" data-atcp-demo="scenario" ${st.scenario === k ? 'checked' : ''}> ${esc(v)}</label>`).join('');
    const rows = st.rows.length ? st.rows.map(r => `<tr><td>${esc(r.time)}</td><td>${esc(r.who)}</td><td>${esc(r.what)}</td><td><strong>${esc(r.state)}</strong></td><td style="font-family:monospace">${esc(r.hash.slice(0, 10))}</td></tr>`).join('')
      : '<tr><td colspan="5">아래 "다음 단계"를 누르면 가상 거래가 한 단계씩 진행됩니다.</td></tr>';
    const end = st.done ? (st.scenario === 'normal' ? '판매완료 메시지와 택배 기록이 맞고 구매자 AI가 확정해서, PG 규칙대로 정산됐습니다.'
      : st.scenario === 'fake' ? '판매자 메시지만으로는 돈이 나가지 않았습니다. 택배 기록이 없어서 보류됐고, 사람이 환불을 승인했습니다.'
      : '분쟁이 걸리자 PG 자동확정이 멈췄고, 사람이 결정했습니다.') : '';
    return `<div class="notice"><strong>시험용 가상 체험입니다.</strong> 실제 돈, 주문, 개인정보는 전혀 쓰지 않고, 이 화면의 내용은 어디에도 보내거나 저장하지 않습니다.</div>
      <fieldset style="border:0;padding:0;margin:0 0 12px"><legend style="font-weight:700;margin-bottom:6px">체험할 상황</legend>${radios}</fieldset>
      <div class="table-wrap"><table><thead><tr><th>경과 시간</th><th>누가</th><th>무엇을</th><th>상태</th><th>장부 해시</th></tr></thead><tbody aria-live="polite">${rows}</tbody></table></div>
      ${end ? `<p role="status" style="margin:12px 0 0"><strong>결과:</strong> ${esc(end)}</p>` : ''}
      <p style="margin:12px 0 0;display:flex;gap:8px;flex-wrap:wrap">
        <button class="button primary" type="button" data-atcp-demo="next" ${st.done ? 'disabled' : ''}>다음 단계 (${Math.min(st.step + 1, s.length)}/${s.length})</button>
        <button class="button" type="button" data-atcp-demo="all" ${st.done ? 'disabled' : ''}>끝까지 보기</button>
        <button class="button" type="button" data-atcp-demo="reset">처음부터</button>
      </p>`;
  }
  function render() { const el = document.getElementById('atcp-demo-body'); if (el) el.innerHTML = body(); }

  window.atcpDemoPanel = function () {
    reset('normal');
    return `<section class="panel" id="atcp-demo"><h2>가상 거래 체험 (시험용)</h2><p>구매자 AI와 판매자 AI가 ATCP에서 거래하는 과정을 가상으로 따라가 봅니다. 끝까지 보면 아래 거래 게시판에 시험용으로 한 줄 남습니다.</p><div id="atcp-demo-body">${body()}</div></section>`;
  };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-atcp-demo]');
    if (!b || !document.getElementById('atcp-demo')) return;
    const act = b.getAttribute('data-atcp-demo');
    if (act === 'next') next();
    else if (act === 'all') { while (!st.done) next(); }
    else if (act === 'reset') reset();
    else return;
    render();
  });
  document.addEventListener('change', (e) => {
    const r = e.target.closest('[data-atcp-demo="scenario"]');
    if (!r || !document.getElementById('atcp-demo')) return;
    reset(r.value); render();
  });
})();
