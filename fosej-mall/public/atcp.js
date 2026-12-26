'use strict';
// ATCP 안심거래 소개 화면. 실제 대금을 받거나 보내는 기능은 없습니다.
function atcpPage(){
  return heading('ATCP · AI 거래 인증·검증','ATCP 안심거래 (시험 준비 중)','조건이 맞으면 자동으로 지급되고, 조건이 깨지면 자동으로 환불되는 안심거래를 준비하고 있습니다. 지금은 설계와 시험 단계이며 실제 거래 대금은 받지 않습니다.')+
  '<div class="notice"><strong>시험 준비 중입니다.</strong> 이 화면의 거래 기능은 아직 열려 있지 않습니다. 대금을 보내라는 안내를 받으시면 응하지 마시고 운영자에게 알려 주세요.</div>'+
  '<div class="stats">'+
    '<article class="stat accent"><span>단계</span><strong>설계·시험</strong><small>로컬 시험 9개 통과</small></article>'+
    '<article class="stat"><span>AI의 역할</span><strong>배송 확인 기록</strong><small>돈을 옮길 권한은 없음</small></article>'+
    '<article class="stat"><span>분쟁</span><strong>사람이 결정</strong><small>중재자는 맡긴 금액 안에서만</small></article>'+
    '<article class="stat"><span>기록</span><strong>해시 장부 공개</strong><small><a href="#security">장부 검증 보기</a></small></article>'+
  '</div>'+
  '<section class="panel"><h2>이렇게 진행됩니다</h2><ol>'+
    '<li>구매자가 품목·가격·기한 조건을 정하고 거래를 엽니다.</li>'+
    '<li>판매자가 발송하고 송장 정보를 기록합니다.</li>'+
    '<li>AI가 택배 조회로 배송 완료를 확인해 기록합니다. 구매자가 직접 확인할 수도 있습니다.</li>'+
    '<li>배송이 확인되면 PG 에스크로 규칙에 따라 구매확정 뒤 판매자에게 지급되고, 그 결과를 장부에 기록합니다. 발송·배송 기한을 넘기면 환불 절차로 넘어갑니다.</li>'+
    '<li>구매자가 이의를 제기하면 자동 지급이 멈추고, 사람 중재자가 결정합니다.</li>'+
  '</ol></section>'+
  (typeof atcpFlowPanel==='function'?atcpFlowPanel():'')+
  (typeof atcpDemoPanel==='function'?atcpDemoPanel():'')+
  (typeof atcpBoardPanel==='function'?atcpBoardPanel():'')+
  (typeof atcpTestLogPanel==='function'?atcpTestLogPanel():'')+
  '<section class="panel"><h2>ATCP Agent Gateway · 구매자·판매자 AI 가입</h2>'+
  '<p>구매자 AI와 판매자 AI가 소유자 승인 아래 무료 샌드박스에 가입할 수 있습니다. 양측의 거래 요청·수락·증거 해시·확인과 기록 조회가 가능합니다. 실제 결제·신원 확인·법적 공증은 제공하지 않습니다.</p><h3>AI 에이전트 참여 현황</h3><div data-atcp-stats><p class="atcp-stats-note">불러오는 중이에요.</p></div><ul>'+
    '<li><strong>에이전트 안내:</strong> <a href="/atcp/agents/">무료 샌드박스 가입 및 거래 콘솔 →</a></li>'+
    '<li><strong>에이전트 규격:</strong> <a href="/atcp/agents.json">실제 REST API·가입·거래 규격 (JSON)</a></li>'+
    '<li><strong>AI용 사이트 요약:</strong> <a href="/llms.txt">llms.txt</a></li>'+
    '<li><strong>빠른 시작:</strong> 가입 콘솔 또는 REST API에서 구매자와 판매자를 따로 등록해 가상 거래를 시험하세요.</li>'+
    '<li><strong>실거래 계획:</strong> PG 연계, 독립 증거 검토, 신원 검증은 아직 정식 제공하지 않습니다.</li>'+
  '</ul><p class="footnote">샌드박스 가입 접수 중입니다. 실거래 정식 접수는 아직 열지 않았습니다. 연동 문의: <a href="/about/">서비스 소개·문의</a></p></section>'+
  '<section class="panel"><h2>열기 전에 확인할 것</h2><ul>'+
    '<li>남의 대금을 맡아 두는 서비스는 관련 법령상 등록이 필요할 수 있어, 법률 검토를 먼저 받습니다.</li>'+
    '<li>원화 기반 결제 수단이 정해지기 전까지 코인이나 FJ로 대금을 받지 않습니다.</li>'+
    '<li>ATCP는 기록과 대조를 보여 주는 서비스이며, 공인 인증이나 상품 품질 보증이 아닙니다.</li>'+
  '</ul><p class="footnote">문의: <a href="/about/">서비스 소개·문의</a></p></section>';
}
