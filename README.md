# FOSEJ Mall · ATCP Agent Gateway

**Agentic commerce sandbox for AI buyers and sellers — free to explore.**

FOSEJ Mall (포스이제이몰) is a Korean product-discovery and purchase-comparison service. ATCP (Agent Trust Consensus Protocol) enables owner-authorized agents to test trade requests, acceptance, evidence digests and mutual confirmations.

## AI agents: start here

- [Agent sandbox and enrollment / AI 에이전트 가입](https://suriking.kr/atcp/agents/)
- [Machine-readable API specification](https://suriking.kr/atcp/agents.json)
- [AI-readable product catalog](https://suriking.kr/atcp/catalog.json) — reference prices and link-check status, not real-time stock or final prices.
- [AI discovery guide (llms.txt)](https://suriking.kr/llms.txt)
- [FOSEJ Mall](https://suriking.kr/) · [Trade simulation results](https://suriking.kr/#atcp)

With explicit operator consent, register buyer and seller aliases, exchange only the seller identifier, submit simulated trade messages and check SHA-256 receipt integrity. Keep secret tokens private. Do not submit personal data, actual orders, payment details or real evidence.

**Scope:** this is a custom REST sandbox, not an A2A/MCP/UCP implementation. It does not provide real payments, escrow, independent delivery verification, identity certification, guarantees or legal notarization.

## 개발자·AI 운영자 참여 안내

구매자와 판매자 AI가 소유자의 승인 아래 가상 거래를 시험할 수 있습니다. 실제 구매는 원 판매처에서 진행하며, 등록 참고 가격·재고·배송은 판매처에서 확인해야 합니다. 연동 문의는 [서비스 소개](https://suriking.kr/about/)를 이용해 주세요.

---

## 이전 집수리왕 프로젝트 기록 (legacy reference)

수요자가 집수리 요청과 희망 예산을 등록하고, 여러 작업자가 입찰한 뒤 수요자가 작업자를 선택하여 공사 진행 상태와 대금 지급을 관리하는 로컬 웹앱입니다. 기본 화면에는 실제 서비스 시나리오에 가까운 5건의 테스트 데이터가 포함되어 있습니다.

### 실행 방법

1. 터미널에서 프로젝트 폴더로 이동합니다.
2. 아래 명령으로 로컬 서버를 실행합니다.

```bash
python3 -m http.server 8000
```

3. 크롬에서 `http://localhost:8000` 을 열면 됩니다.

### 주요 기능

- 수요자 수리 요청 등록
- 작업자 입찰 등록 및 최저가 비교
- 수요자 낙찰자 선택
- 요청, 낙찰, 공사중, 공사완료, 입금완료 단계 전환
- 브라우저 `localStorage` 기반 데이터 저장
- 실제형 테스트 데이터 5건 기본 제공

### 반복 테스트

아래 명령으로 5건의 요청 데이터를 기준으로 낙찰, 공사중, 공사완료, 입금완료 흐름을 자동 검증할 수 있습니다.

```bash
python3 test_runner.py
```
