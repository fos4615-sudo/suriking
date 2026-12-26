'use strict';
// ATCP 거래 흐름도와 거래 게시판.
// 게시판에는 실제로 기록된 것만 보여 준다: 공개 장부의 일일 해시 기록(실제)과
// 이 브라우저에서 방문자가 체험으로 만든 가상 거래(시험용). 꾸민 거래 기록은 넣지 않는다.
(function () {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- 흐름도 ----------
  const box = (n, who, text, tone) => {
    const bg = tone === 'money' ? '#fff4d6' : tone === 'check' ? '#e8f4d8' : tone === 'warn' ? '#fde6df' : '#ffffff';
    return `<li style="list-style:none;background:${bg};border:1px solid #d5dacb;border-radius:12px;padding:12px 14px;color:#182027">
      <div style="font-size:12px;color:#4d5a52;font-weight:700">${n}. ${esc(who)}</div><div style="font-size:15px">${esc(text)}</div></li>`;
  };
  const arrow = '<li aria-hidden="true" style="list-style:none;text-align:center;color:#6b7d55;font-size:20px;line-height:1">↓</li>';
  const side = (title, items) => `<div style="border:1px dashed #c96a4a;border-radius:12px;padding:12px 14px;background:#fff8f5;color:#182027">
      <div style="font-weight:700;margin-bottom:4px">${esc(title)}</div><ol style="margin:0;padding-left:18px">${items.map(i => `<li>${esc(i)}</li>`).join('')}</ol></div>`;

  window.atcpFlowPanel = function () {
    const main = [
      box(1, '구매자(사람)', '본인인증 후 내 AI에게 위임장을 줍니다. 한도·품목·판매처·기한을 정해요.'),
      box(2, '구매자 AI', '위임장 범위 안에서 주문합니다.'),
      box(3, 'PG 에스크로', '구매자가 결제한 돈을 PG가 보관합니다. ATCP는 돈을 맡지 않아요.', 'money'),
      box(4, '판매자 AI', '판매접수. ATCP가 결제가 들어왔는지 확인합니다.'),
      box(5, '판매자 AI', '상품을 보내고 택배사·송장번호를 등록합니다.'),
      box(6, '판매자 AI', '판매완료 메시지를 보냅니다.'),
      box(7, 'ATCP', '택배사 기록을 따로 조회해 판매자 메시지와 맞는지 확인합니다.', 'check'),
      box(8, '구매자 AI', '위임장 규칙대로 구매확정합니다.'),
      box(9, 'PG 에스크로', '구매확정 뒤 PG 정산일에 판매자에게 지급합니다.', 'money'),
      box(10, 'ATCP', '판매자 AI와 구매자 AI에 거래 완료를 알립니다.', 'check')
    ];
    const flow = main.flatMap((b, i) => i ? [arrow, b] : [b]).join('');
    return `<section class="panel" id="atcp-flow"><h2>ATCP 거래 흐름도</h2>
      <p>주문부터 지급까지 한눈에 보는 그림입니다. 모든 단계는 ATCP 해시 장부에 기록돼요.</p>
      <div style="display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start">
        <ol role="list" aria-label="정상 거래 순서" style="flex:2 1 320px;margin:0;padding:0;display:flex;flex-direction:column;gap:6px">${flow}</ol>
        <div style="flex:1 1 240px;display:flex;flex-direction:column;gap:12px">
          ${side('7번에서 택배 기록이 다르면', ['돈이 나가지 않고 보류됩니다.', '택배 기록이 늦게 확인되면 다시 진행합니다.', '배송 기한이 지나면 운영자 승인 후 PG가 환불합니다.'])}
          ${side('9번 전에 분쟁이 생기면', ['구매자 AI가 분쟁을 겁니다.', 'ATCP가 PG에 구매거절을 알려 자동 지급을 멈춥니다.', '운영자(사람)가 자료를 보고 결정합니다.'])}
          ${side('판매자가 취소하면', ['PG가 바로 환불합니다.'])}
        </div>
      </div>
      <p class="footnote">돈을 보관하고 지급하는 것은 PG 에스크로이고, ATCP는 확인과 기록을 맡습니다.</p></section>`;
  };

  // 쪽 번호: 현재 쪽 주변 최대 10개와 처음·이전·다음·끝
  function pager(cur, pages, attr) {
    if (pages <= 1) return '';
    const first = Math.max(1, Math.min(cur - 4, pages - 9)), last = Math.min(pages, first + 9);
    const btn = (n, label, aria, on) => `<button type="button" class="button${on ? ' primary' : ''}" ${attr}="${n}" aria-label="${aria}"${on ? ' aria-current="page"' : ''}>${label}</button>`;
    const nums = []; for (let n = first; n <= last; n++) nums.push(btn(n, n, n + '쪽', n === cur));
    return `<p style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 0">${cur > 1 ? btn(1, '처음', '첫 쪽') + btn(cur - 1, '이전', '이전 쪽') : ''}${nums.join('')}${cur < pages ? btn(cur + 1, '다음', '다음 쪽') + btn(pages, '끝', '마지막 쪽 ' + pages) : ''}</p>`;
  }

  // ---------- 거래 게시판 ----------
  const demoTrades = []; // 이 브라우저, 이 화면을 연 동안만. 저장하거나 보내지 않는다.
  let anchors = null, anchorsError = false, page = 1;
  const PER = 10;

  window.atcpRecordDemoTrade = function (t) {
    demoTrades.unshift({ ...t, at: new Date() });
    renderBoard();
  };

  function loadAnchors() {
    if (anchors || anchorsError) return;
    fetch('/ledger-anchors/log.csv', { cache: 'no-store' }).then(r => { if (!r.ok) throw Error(); return r.text(); }).then(txt => {
      anchors = txt.trim().split(/\r?\n/).slice(1).map(l => l.split(',')).filter(c => /^\d{4}-\d{2}-\d{2}$/.test(c[0]) && /^[0-9a-f]{64}$/.test(c[2] || ''))
        .map(c => ({ date: c[0], records: Number(c[1]) || 0, hash: c[2], ok: c[3] === 'true' })).reverse();
      renderBoard();
    }).catch(() => { anchorsError = true; renderBoard(); });
  }

  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const tag = (text, bg) => `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;background:${bg};color:#182027">${esc(text)}</span>`;

  function boardBody() {
    const rows = [];
    demoTrades.forEach(t => rows.push({ kind: tag('시험용', '#ffe7a3'), date: fmt(t.at), what: `가상 거래 체험 · ${t.scenario}`, state: t.result, hash: t.hash }));
    (anchors || []).forEach(a => rows.push({ kind: tag('공개 장부', '#d8efc0'), date: a.date + ' 00:13', what: `회원 장부 일일 공개 기록 · 누적 ${a.records}건`, state: a.ok ? '검증 통과' : '확인 필요', hash: a.hash }));
    const pages = Math.max(1, Math.ceil(rows.length / PER)); if (page > pages) page = pages;
    const shown = rows.slice((page - 1) * PER, page * PER);
    const total = rows.length;
    const body = shown.length ? shown.map((r, i) => `<tr><td>${total - ((page - 1) * PER + i)}</td><td>${r.kind}</td><td>${esc(r.date)}</td><td>${esc(r.what)}</td><td>${esc(r.state)}</td><td style="font-family:monospace">${esc(String(r.hash).slice(0, 12))}</td></tr>`).join('')
      : `<tr><td colspan="6">${anchorsError ? '공개 장부를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.' : '기록을 불러오고 있습니다.'}</td></tr>`;
    const nav = pager(page, pages, 'data-atcp-board-page');
    return `<div class="notice"><strong>실제 ATCP 거래는 아직 없습니다.</strong> 결제 기능은 사업자 요건과 PG 계약 뒤에 열립니다. 지금 게시판에는 실제로 남은 공개 장부 기록과, 이 브라우저에서 직접 해 본 시험용 체험만 보입니다.</div>
      <div class="table-wrap"><table><thead><tr><th>번호</th><th>구분</th><th>일시</th><th>내용</th><th>상태</th><th>해시</th></tr></thead><tbody aria-live="polite">${body}</tbody></table></div>${nav}
      <p class="footnote">시험용 행은 이 화면을 닫으면 사라지고, 다른 방문자에게 보이지 않습니다. 공개 장부 기록은 매일 00:13에 GitHub에 남는 해시입니다. <a href="#security">장부 검증 보기</a></p>`;
  }
  function renderBoard() { const el = document.getElementById('atcp-board-body'); if (el) el.innerHTML = boardBody(); }

  window.atcpBoardPanel = function () {
    queueMicrotask(loadAnchors);
    return `<section class="panel" id="atcp-board"><h2>ATCP 거래 게시판</h2><div id="atcp-board-body">${boardBody()}</div></section>`;
  };

  // ---------- 매시간 AI 거래 시험 기록 ----------
  let tlog = null, tlogError = false, tpage = 1;
  function loadTestLog() {
    if (tlog || tlogError) return;
    fetch('/atcp-tests/log.json', { cache: 'no-store' }).then(r => { if (!r.ok) throw Error(); return r.json(); })
      .then(d => { tlog = d && Array.isArray(d.rows) ? d : { rows: [] }; renderTestLog(); })
      .catch(() => { tlogError = true; renderTestLog(); });
  }
  function testLogBody() {
    if (!tlog) return `<p>${tlogError ? '시험 기록을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.' : '시험 기록을 불러오고 있습니다.'}</p>`;
    const rows = tlog.rows, total = rows.length;
    const pages = Math.max(1, Math.ceil(total / PER)); if (tpage > pages) tpage = pages;
    const shown = rows.slice((tpage - 1) * PER, tpage * PER);
    const fails = rows.filter(r => r.result === '실패').length;
    const body = shown.length ? shown.map((r, i) => `<tr><td>${total - ((tpage - 1) * PER + i)}</td><td>${r.kind === '가입판 자체 점검' ? tag('가입판 자체 점검', '#d6ecff') : tag('시험용 가상 거래', '#ffe7a3')}</td><td>${esc(r.at)}</td><td>${esc(r.run)}회</td><td>${esc(r.case)}</td><td>${r.product ? esc(r.product) + (r.price ? ' · ' + Number(r.price).toLocaleString('ko-KR') + '원' : '') : '-'}</td><td>${r.result === '실패' ? '<strong style="color:#b3261e">실패</strong>' : esc(r.result)}</td><td>${esc(r.problem || '-')}</td><td>${esc(r.fix || '-')}</td></tr>`).join('')
      : '<tr><td colspan="8">아직 시험 기록이 없습니다.</td></tr>';
    const nav = pager(tpage, pages, 'data-atcp-test-page');
    return `<p>마지막 시험: <strong>${esc(tlog.updatedAt || '-')}</strong> (한국시간) · 누적 ${esc(tlog.runs || 0)}회차 · 기록 ${total}줄 · 실패 ${fails}줄</p>
      <div class="table-wrap"><table><thead><tr><th>번호</th><th>구분</th><th>시각</th><th>회차</th><th>경우</th><th>주문 상품</th><th>결과</th><th>발견한 문제</th><th>고친 내용</th></tr></thead><tbody>${body}</tbody></table></div>${nav}`;
  }
  function renderTestLog() { const el = document.getElementById('atcp-tests-body'); if (el) el.innerHTML = testLogBody(); }
  window.atcpTestLogPanel = function () {
    queueMicrotask(loadTestLog);
    return `<section class="panel" id="atcp-tests"><h2>AI 거래 시험 기록 (매시간)</h2>
      <p>매시간 21분에 구매자 AI와 판매자 AI의 가상 거래를 여러 경우로 돌려 보고 결과를 남깁니다. 주문 상품은 쇼핑몰에 등록된 상품에서 고르고, 매일 새로 들어온 상품을 먼저 씁니다. 모두 시험용 가상 거래이며 실제 돈과 개인정보는 쓰지 않습니다. 최신 기록이 위에 있고, 10줄씩 나눠 보여 줍니다.</p>
      <div id="atcp-tests-body">${testLogBody()}</div></section>`;
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-atcp-test-page]');
    if (!b || !document.getElementById('atcp-tests')) return;
    tpage = Number(b.getAttribute('data-atcp-test-page')) || 1; renderTestLog();
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-atcp-board-page]');
    if (!b || !document.getElementById('atcp-board')) return;
    page = Number(b.getAttribute('data-atcp-board-page')) || 1; renderBoard();
  });
})();
