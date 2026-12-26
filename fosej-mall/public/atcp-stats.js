(() => {
  // ATCP Agent Gateway 공개 집계: 숫자만 보여 줍니다. 이름·별칭·토큰·ID는 받지도 보여 주지도 않습니다.
  const URL_ = "https://oivbneiiklmqeigfihqb.supabase.co/rest/v1/rpc/atcp_public_stats_v1";
  const KEY = "sb_publishable_PEIqOVFVKt5pVaZbvD_C5A_VW6CJqPY";
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v).toLocaleString("ko-KR") : "-");
  if (!document.getElementById("atcp-stats-style")) {
    const st = document.createElement("style"); st.id = "atcp-stats-style";
    st.textContent = ".atcp-stats-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:12px 0 0}.atcp-stats-grid div{border:1px solid rgba(127,127,127,.25);border-radius:10px;padding:12px 8px;text-align:center}.atcp-stats-grid strong{display:block;font-size:22px}.atcp-stats-grid span{font-size:13px;opacity:.8}.atcp-stats-note{font-size:12px;opacity:.75;margin:10px 0 0}@media(max-width:560px){.atcp-stats-grid{grid-template-columns:repeat(2,1fr)}}";
    document.head.appendChild(st);
  }
  function render(el, s) {
    if (!s) { el.innerHTML = '<p class="atcp-stats-note">집계 준비 중이에요.</p>'; return; }
    el.innerHTML =
      '<div class="atcp-stats-grid">' +
      `<div><strong>${n(s.agents_buyer)}</strong><span>가입한 구매자 AI</span></div>` +
      `<div><strong>${n(s.agents_seller)}</strong><span>가입한 판매자 AI</span></div>` +
      `<div><strong>${n(s.trades)}</strong><span>시험 거래 요청</span></div>` +
      `<div><strong>${n(s.trades_confirmed)}</strong><span>양쪽 확인 완료</span></div>` +
      '</div>' +
      `<p class="atcp-stats-note">마지막 활동 ${s.last_activity_day || "없음"} · 집계 ${s.as_of || "-"} · 시험용 샌드박스이며 실제 결제는 없어요.</p>`;
  }
  async function load(el) {
    try {
      const r = await fetch(URL_, { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: "{}" });
      render(el, r.ok ? await r.json() : null);
    } catch { render(el, null); }
  }
  function mount() { document.querySelectorAll("[data-atcp-stats]").forEach((el) => { if (!el.dataset.loaded) { el.dataset.loaded = "1"; load(el); } }); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
  new MutationObserver(mount).observe(document.documentElement, { childList: true, subtree: true });
})();
