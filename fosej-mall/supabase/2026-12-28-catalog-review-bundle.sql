-- 한 번에 실행 묶음 (12/28): ① AI 주문 상품·가격 확인 ② 상품 목록에 가격 채우기 ③ 관리자 상품평 금지
-- ATCP 가입판: 쇼핑몰 상품 주문은 상품 목록·가격 확인 (다니엘 12/28 '3번부터 만들기')
-- 참조(reference)가 mall-<상품번호> 로 시작하는 주문만 확인한다. 그 밖의 참조는 판매자 AI 자체 상품으로 보고 지금처럼 받되, 결과에 catalog_checked=false 로 표시한다.
-- 가격은 public.products.price_krw (products.sql 실행 때 채워짐). 기존 거래·자체 점검·다른 동작은 그대로.
begin;
alter table public.products add column if not exists price_krw integer;
alter table atcp_agent_v1.trades add column if not exists product_id text;

create or replace function atcp_agent_v1.trade_json(t atcp_agent_v1.trades) returns jsonb
language sql stable set search_path to '' as $$
  select jsonb_build_object('trade_id',t.id,'buyer_id',t.buyer_id,'seller_id',t.seller_id,'amount_krw',t.amount_krw,
    'reference',t.reference,'status',t.status,'evidence_sha256',t.evidence_sha256,'receipt_payload',t.receipt_payload,
    'receipt_sha256',t.receipt_sha256,'created_at',t.created_at,'updated_at',t.updated_at,'expires_at',t.expires_at,
    'resolution_note',t.resolution_note,'environment','sandbox','funds_moved',false,'identity_verified',false,
    'independent_evidence_verified',false,'product_id',t.product_id,'catalog_checked',t.product_id is not null)
$$;

create or replace function public.atcp_agent_action_v1(p_token text, p_action text, p_trade_id uuid default null,
  p_seller_id uuid default null, p_amount integer default null, p_reference text default null, p_evidence_hash text default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare a atcp_agent_v1.agents%rowtype; t atcp_agent_v1.trades%rowtype; h text; target text; payload text; out_json jsonb; pid text; cat_price integer;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'invalid credentials'; end if;
  h := encode(sha256(convert_to(p_token,'UTF8')),'hex');
  select * into a from atcp_agent_v1.agents where token_hash=h and status='sandbox_active' for update;
  if not found then raise exception 'invalid credentials'; end if;
  perform atcp_agent_v1.expire_due();
  if p_action='profile' then
    return jsonb_build_object('agent_id',a.id,'name',a.name,'role',a.role,'status',a.status,'created_at',a.created_at,
      'environment','sandbox','identity_verified',false,'production_enabled',false);
  end if;
  if p_action='revoke' then
    update atcp_agent_v1.agents set status='revoked',revoked_at=now() where id=a.id;
    return jsonb_build_object('agent_id',a.id,'status','revoked');
  end if;
  if p_action='list' then
    select coalesce(jsonb_agg(atcp_agent_v1.trade_json(q.trade_row) order by q.created_at desc),'[]'::jsonb) into out_json
    from (select tt as trade_row, tt.created_at from atcp_agent_v1.trades tt
          where tt.buyer_id=a.id or tt.seller_id=a.id order by tt.created_at desc limit 50) q;
    return jsonb_build_object('trades',out_json,'environment','sandbox','limit',50);
  end if;
  if p_action='create' then
    if a.role<>'buyer' or p_seller_id is null or p_seller_id=a.id or p_amount is null or p_amount not between 1 and 1000000
       or p_reference is null or p_reference !~ '^[A-Za-z0-9._-]{1,64}$' then
      raise exception 'invalid buyer trade request';
    end if;
    select * into t from atcp_agent_v1.trades where buyer_id=a.id and reference=p_reference for update;
    if found then
      if t.seller_id<>p_seller_id or t.amount_krw<>p_amount then raise exception 'reference conflict'; end if;
      return atcp_agent_v1.trade_json(t);
    end if;
    if not exists(select 1 from atcp_agent_v1.agents where id=p_seller_id and role='seller' and status='sandbox_active') then
      raise exception 'seller not available';
    end if;
    -- 쇼핑몰 상품 주문: 참조가 mall-<상품번호>로 시작하면 공개 상품 목록과 가격을 확인한다 (12/28)
    if p_reference ~ '^mall-' then
      if p_reference !~ '^mall-[0-9a-f]{32}(\.[A-Za-z0-9_-]{1,26})?$' then raise exception 'invalid catalog reference: use mall-<product_id> or mall-<product_id>.<suffix>'; end if;
      pid := substr(p_reference, 6, 32);
      select pr.price_krw into cat_price from public.products pr where pr.id=pid and pr.active;
      if not found then raise exception 'catalog product not available'; end if;
      if cat_price is null then raise exception 'catalog product has no price'; end if;
      if p_amount <> cat_price then raise exception 'amount does not match catalog price'; end if;
    end if;
    perform pg_advisory_xact_lock(hashtext('atcp_agent_v1:create'));
    if (select count(*) from atcp_agent_v1.trades where buyer_id=a.id and created_at>now()-interval '24 hours')>=20
       or (select count(*) from atcp_agent_v1.trades where created_at>now()-interval '24 hours')>=200
       or (select count(*) from atcp_agent_v1.trades)>=10000 then
      raise exception 'sandbox transaction limit reached';
    end if;
    insert into atcp_agent_v1.trades(buyer_id,seller_id,amount_krw,reference,product_id) values (a.id,p_seller_id,p_amount,p_reference,pid) returning * into t;
    insert into atcp_agent_v1.events(trade_id,actor_id,action,state) values (t.id,a.id,'create',t.status);
    return atcp_agent_v1.trade_json(t);
  end if;
  if p_action is null or p_action not in ('get','accept','evidence','confirm','dispute','cancel') or p_trade_id is null then
    raise exception 'unknown action or missing trade ID';
  end if;
  select * into t from atcp_agent_v1.trades where id=p_trade_id and (buyer_id=a.id or seller_id=a.id) for update;
  if not found then raise exception 'trade not found or access denied'; end if;
  if p_action='get' then
    return atcp_agent_v1.trade_json(t) || jsonb_build_object('events',(select coalesce(jsonb_agg(jsonb_build_object(
      'action',e.action,'state',e.state,'actor_id',e.actor_id,'created_at',e.created_at) order by e.seq),'[]'::jsonb)
      from atcp_agent_v1.events e where e.trade_id=t.id));
  end if;
  if p_action='accept' and a.id=t.seller_id and t.status='proposed' then target:='accepted';
  elsif p_action='evidence' and a.id=t.seller_id and t.status='accepted' and p_evidence_hash is not null and p_evidence_hash ~ '^[0-9a-f]{64}$' then target:='evidence_submitted';
  elsif p_action='confirm' and a.id=t.buyer_id and t.status='evidence_submitted' and t.evidence_sha256 is not null then target:='confirmed';
  elsif p_action='dispute' and t.status in ('proposed','accepted','evidence_submitted') then target:='disputed';
  elsif p_action='cancel' and a.id=t.buyer_id and t.status='proposed' then target:='cancelled';
  else raise exception 'role, evidence or state transition not permitted';
  end if;
  if target='confirmed' then
    payload := jsonb_build_object('proof_type','ATCP_SANDBOX_STATE_RECEIPT_V1','trade_id',t.id,'buyer_id',t.buyer_id,
      'seller_id',t.seller_id,'amount_krw',t.amount_krw,'reference',t.reference,'seller_evidence_sha256',t.evidence_sha256,
      'confirmed_at',now(),'environment','sandbox','funds_moved',false,'independent_evidence_verified',false)::text;
  end if;
  update atcp_agent_v1.trades set status=target, updated_at=now(),
    evidence_sha256=case when target='evidence_submitted' then p_evidence_hash else evidence_sha256 end,
    receipt_payload=case when target='confirmed' then payload else receipt_payload end,
    receipt_sha256=case when target='confirmed' then encode(sha256(convert_to(payload,'UTF8')),'hex') else receipt_sha256 end
  where id=t.id returning * into t;
  insert into atcp_agent_v1.events(trade_id,actor_id,action,state) values (t.id,a.id,p_action,target);
  return atcp_agent_v1.trade_json(t);
end $function$;
commit;

-- FOSEJ Mall 상품 목록 → Supabase (상품평 확인용). 자동 생성 파일, 직접 고치지 마세요.
begin;
update public.products set active = false;
alter table public.products add column if not exists price_krw integer;
insert into public.products(id,name,url,price_krw) values
('cc5417348abb4dabf8adba86ec17f2c1','(신선집중) 고기중독 삼겹살 2KG 통삼겹/수육용/구이용 (4kg 구매 시 3000원 추가할인)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F539874075',3000),
('cb9d9373af37085ef79657663d7d07f2','금강만두 육개장 630g x5봉/ 부산명물 맛집 / 진한국물과 푸짐한 건더기 / 복수구매시 2000원 추가할인','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=C346632724',2000),
('268a988001a3a5f7cc8a7651a7abcac9','(오늘한정 P당.600원대) 캐시10%+GS2천원+2/3구매사은품) 좋은느낌 입는오버 소/중/대 8PX4팩 (최신제조)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=B840642733',600),
('f823858e21721b3f1cdaf1e9476384fb','(990원부터/20%추가할인)겨울 한파 두껍고 따뜻한 방한 스포츠 터치 장갑/ 연말 재고 땡처리 최저가','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F611150211',990),
('0f955c67bed536a274e74304519abd53','고소하고 쫄깃한 오븐 초벌 돼지막창 1kg+1kg (총 2kg) (소스 2팩 증정)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F515316453',23670),
('1b83fdd3b33e9cb8c6a74de3ef4f350d','고소한 일품 구이용 삼겹살 5kg (500g x 10개 소분포장) 냉동','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F710408612',43220),
('09e242ad24e318bc321f1f583785ad16','(신선집중)(감귤 생산 농가돕기) 제주농협 귤로장생 조생감귤 노지감귤 4.5kg (2S-L)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=C469041944',14330),
('3f8e50d47fa4ba8b17d092ad2bb31d75','콜핑 FW 남성 여성 겨울 등산 경량 패딩 자켓 점퍼 덕다운 구스다운 기모 본딩 긴팔티 바지','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=B266101322',32000),
('3156beaf46c7ad6da6214e0f343ac06b','(신선집중) 꼬소한 한입 삼겹살 500g x 4팩 (총 2kg) 4kg 이상 주문 시 1000원 할인','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F319473925',17900),
('438708daf3ac3c0f5b62698e3f1b3944','월드크린 테프론 테이프 4m, 5개','https://www.coupang.com/vp/products/8232337945?itemId=23695028158&vendorItemId=91257974017',1970),
('8f9b8810494104b38f7a31d85ba281c4','[30%+T11%]크로커다일 편안한 데일리 브라/팬티/세트 단독 구성','https://www.11st.co.kr/products/2218566546',10000),
('50c7a770927544f549ce2cde496d6810','셀린느 셀린느 26FW Narrow Beanie (AA0NZ5409 38NO) (내로우 비니)','https://m.ssg.com/item/itemView.ssg?itemId=3000821466546&siteNo=6004&salestrNo=6005',904940),
('8df01dee6746f2b2d023e963a75be425','아이오페 [2026 어워즈 / 입문 레티놀] 아이오페 슈퍼바운스 세럼 30+30mL 리필 기획','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001005470',35900),
('2a62a311a9c69099c4b4969626450a20','레이브 Reversible Suede Half Mustang VM6WMB10_3color','https://www.musinsa.com/products/7604508',278400),
('2114fcda4844bf50c1020e0f0385f00d','헬로우슬립 [쿠폰] 국내생산 카스테라 워싱 사계절/한파용 옥수수솜 차렵이불세트 SS/QK -43컬러','https://ohou.se/productions/767440/selling',39900),
('ff8136a96e5884836dc1956f30872c56','[Kurly''s] 동물복지 유정란 20구','https://www.kurly.com/goods/5029850',8990),
('49a3118df3dae0fabffc179d756d827b','서늘한 대화 · 정재승 저','https://www.yes24.com/Product/Goods/197648352',19800),
('ef7b2618c50b299d2831ffddcfc9e843','(신세계마산점)내가아는 모든핏 사방스판 히든밴딩 전체밴딩 와이드/스트레이트/테이퍼드/베럴 사계절 ...','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F392768843',20720),
('56196187818104b2f4b7c7550cd53777','인앳홈 배수구 청소 클리너 후크, 오렌지, 6개','https://www.coupang.com/vp/products/8529475445?itemId=28612966464&vendorItemId=95389982844',3900),
('23bbd6b4453f7d71075ac7200d0fa9a3','LS 화재대피용 습식 방연 마스크','https://www.11st.co.kr/products/3232656579',19800),
('4edb1462febf0683a15a48c3e7be04a2','(최종가/39000원) 고소한 일품 구이용 삼겹살 5kg (500g x 10개 소분포장) 냉동 선착순 1000개 kg당 7800원','https://item.gmarket.co.kr/Item?goodscode=4902274464',43310),
('ba65b98ade065155bebdab151e9459bb','폴햄 남여공용 무브 덕다운 롱 패딩_PHF4JP3990','https://m.ssg.com/item/itemView.ssg?itemId=1000895961130&siteNo=6004&salestrNo=6005',65430),
('1e4a142cc544be5efe8bf6598382012d','메디힐 [2026 어워즈/15년 연속 1위] 메디힐 에센셜 마스크팩 10+1매/10매 7종 골라담기','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000000223414',10000),
('02024434f1c5dc297122f2e8ff9a1d34','헤지스 [HIS] 블랙 발마칸 코트','https://www.musinsa.com/products/7381419',419000),
('4f434d16a13d12127d0b63270aa35c35','루시아이 데이오프 산타 미니어처 피규어 크리스마스 소품 장식 인테리어 방문손잡이커버 문고리 커버','https://ohou.se/productions/4363374/selling',2900),
('462211b0e6625fb1254dcb882527b23d','[KF365] 1+ 한우 국거리 300g(냉장)','https://www.kurly.com/goods/5103617',15990),
('4a8611adf6145aa8266d1cbe713bee62','2027 큰별쌤 최태성 한국사능력검정시험 심화(1·2·3급) 상 · 최태성 저','https://www.yes24.com/Product/Goods/202621104',17100),
('aab7eb152f6554235cdc4e20c36f52cd','숨 순수 소프트 3겹 30m 30롤 2팩 100% 천연펄프 무형광 화장지 대용량 구성 가정용 업소용 추천','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=C334922878',17500),
('b6e0af2c840f3f0d69eee8dfc8e8e5b9','크리스마스 오너먼트 볼 10p 세트, 레드실버, 1세트','https://www.coupang.com/vp/products/8204354337?itemId=25557208480&vendorItemId=92548580736',1720),
('7b823d629353e2acf1d9e8861d4fdf0f','[쿡솜씨] [쿡솜씨 한탕식] 얼큰국밥 5종 세트 냉동 밀키트','https://www.11st.co.kr/products/9664916948',25520),
('b1158596fe880de616d5e55dfa4c2ad5','(타임딜 한정수량)자연산 100프로 못난이 모짜렐라 치즈 1kg 파지 (피자)','https://item.gmarket.co.kr/Item?goodscode=4318327998',12700),
('7e6c1e0b8829e8041df5c686c7259757','라코스테 방모 크루넥 스웨터 AH2916-55N.','https://m.ssg.com/item/itemView.ssg?itemId=1000895182835&siteNo=7008&salestrNo=6005',155400),
('7ae6eb237c955bf4fc8d39e3ed80993d','에스트라 [어워즈1등] 에스트라 아토베리어365 크림 80ml 어워즈 한정기획 (+립밤 본품 10g)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001004778',25500),
('10df9458982cc9969de79b3ec201a820','노스페이스 NS85S31A 눕시 뮬 BLACK','https://www.musinsa.com/products/7624342',71200),
('7c892de322ee5e36eb9bcadb698af4aa','타카타카 new39컬러 유아KC인증 솔리드/스트라이프패턴 WP워터쉴드 방수매트리스커버 13사이즈','https://ohou.se/productions/107013/selling',9900),
('6a538f81bbb7d5e05be63c258b0cc08d','[스윗밸런스] 오늘의 샐러드 10종 (택1)','https://www.kurly.com/goods/5066426',5400),
('6e2b1a97a45a400c68a6c167f601741d','2027 큰별쌤 최태성 한국사능력검정시험 심화(1·2·3급) 하 · 최태성 저','https://www.yes24.com/Product/Goods/202621205',16650),
('44530fe7ed9482952c4e6294e9f15355','(신선집중) 두메산골 당일손질 냉장 닭다리살(정육) 1kg+1kg 총2kg','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=C410612370',19260),
('94e7e67e4812b365950ee381f6c80e7a','종가 깔끔하고 시원한 맛 김장김치, 9kg, 1개','https://www.coupang.com/vp/products/8422678874?itemId=24363665408&vendorItemId=91378974955',72900),
('e63333b5e304e2e29aeceba0337a2bcf','[매일] 매일두유 99.9 190ml, 48개','https://www.11st.co.kr/products/9434550528',28900),
('15dde3709f8eb341529ae449ac385d4c','[라렌느]라렌느 모달 스킨 요술티셔츠 패키지(4종)_667105','https://m.ssg.com/item/itemView.ssg?itemId=1000894710456&siteNo=6004&salestrNo=6005',29740),
('64981937e9e168250b3fc59572f0270b','메디힐 [2026 어워즈/3년 연속 1위] 메디힐 더마 토너패드 100+100매 기획 7종 골라담기','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001004450',28900),
('010aeed478dfef58970f7e6096b4eca6','압도 [오리지널] 압도×블랙컴뱃 올라운더 반소매 티셔츠','https://www.musinsa.com/products/8004810',69000),
('29a042ad6b3b2f7376008d1e0e4b879c','가구의정석 [오늘의집 단독] 토리 와이드 3단/5단 서랍장 800/1000/1200 수납장','https://ohou.se/productions/3550577/selling',99000),
('b4479a0a84553e77080532039ddb7a25','[남향푸드또띠아] 간편 브리또 16종 2개입 (택1)','https://www.kurly.com/goods/1000127954',5920),
('0a536c31d691e197126eff17931e5947','싯다르타 · 헤르만 헤세 저/박병덕 역','https://www.yes24.com/Product/Goods/257435',7200),
('5a5ee9b6acba92903ce69222a26db164','실비집 소국밥 600g x 5개/ 소고기무국 소고기국밥/ 고품질 양지와 국산 무의 깔끔한 감칠맛','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=C707227971',15510),
('71b04bd7f96a66d32c239c26ea97d5e0','말표 아로맥스 프리미엄 구두약','https://www.coupang.com/vp/products/2045939811?itemId=27525084952&vendorItemId=94489805887',1680),
('ec7aa94a596ecde3fa8eabb6b254daaf','아울북 그리스 로마 신화 53 - 네 황제의 해와 플라비우스 왕조','https://www.11st.co.kr/products/9713113099',15210),
('ec89227aca39ffffe8b2af079c838221','(쌀곳간)(신세계강남점)2026년 햅쌀특등급 식감에 반한쌀 새청무 10kg','https://item.gmarket.co.kr/Item?goodscode=4868537353',33450),
('8b80a8b5108f3f3365c52ad2d7c078eb','라코스테 26FW  여성 루미에르 다이아퀼팅 경량 다운  BF365E-56N 연베이지 • S69','https://m.ssg.com/item/itemView.ssg?itemId=1000879843452&siteNo=6009&salestrNo=1004',485100),
('8a48d413944e9472814235d3aaa08fc1','메디큐브 [110ML대용량/보습광채앰플]메디큐브 PDRN 핑크 펩타이드 앰플 50ml 2026 어워즈 한정기획','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001003919',25600),
('fe51a17e52b39c7aabb4441f47664633','헬리녹스 웨어 ZERO 솔라 다운_Cinder','https://www.musinsa.com/products/7568495',619200),
('296f8d614ccf0735d99373a9dd2826fe','데일리리빙 헤이 모듈 거실수납장(서랍형/도어형)400/600/800/1200','https://ohou.se/productions/4162865/selling',89000),
('d1eb8672b5b3f504d9afdede5e39d955','한통 양배추 900g','https://www.kurly.com/goods/5053496',4990),
('6b8c0da7f72c9dad8b159be064274294','가호 · 무라카미 하루키 저/홍은주 역','https://www.yes24.com/Product/Goods/197068949',16650),
('d34049b579fe94545a4e301c5d3899a5','신라면 10입 + 너구리 5입 + 짜파게티 5입 (총 20봉)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=E278467869',15060),
('1027f257179e2a77ceedab02c2175e3f','탐사 다용도 비닐 이어캡, 투명, 100개','https://www.coupang.com/vp/products/8989597066?itemId=26331138012&vendorItemId=93308400766',2690),
('a0513da169ee22c9117c941c8ff9bda9','풀토래 닭가슴살 10팩 맛보기세트_국내산','https://www.11st.co.kr/products/2826616754',17900),
('1156153765c9972e9a6006b2538f318a','코카콜라 190ml x 60캔','https://item.gmarket.co.kr/Item?goodscode=4673838399',31610),
('169317d64c470b9241e8ed8a9ba5e397','UGG [공식](남녀공용)26FW 타즈먼아웃포스트Tasman Outpost(1656301012)','https://m.ssg.com/item/itemView.ssg?itemId=1000864070565&siteNo=6009&salestrNo=1004',298000),
('8dabdce8a97ceb95b97455ea7ae4f7bb','라곰 [수분민감] 라곰 셀럽 마이크로 폼 클렌저 120mL x 2 단품/기획 택 1','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000000230821',24600),
('fefdced6eba15f470c2bac572b919a79','엘무드 블라크 하이넥 코트 카키 베이지','https://www.musinsa.com/products/7034036',432000),
('d5096b67cb016048f63a732f1612ab9c','아이러브베베 시그니앙75 라포레 70매 20팩 캡형 75평량 아기물티슈','https://ohou.se/productions/4055202/selling',40000),
('aa1b80d0fbe280cde5a307c8b5cff0f0','[KF365] 노르웨이 생연어회 200g (냉장)','https://www.kurly.com/goods/5138716',14450),
('de02e23380d6aca1566821507cb0fd5d','모순 · 양귀자 저','https://www.yes24.com/Product/Goods/8759796',11700),
('846a5b081a42a792858ab248b960fe7a','(사업자) 백설 하얀 설탕 3kg 6봉','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F637558401',29850),
('2ce60485364d074adcff0d7ceb0c020d','코멧 기본 투명 게임카드용 카드 슬리브, 100개','https://www.coupang.com/vp/products/8452468258?itemId=24455753177&vendorItemId=91469516465',3690),
('b8c04afa65a5767ff74efeb631646461','HACCP 구운란 대란 구운 계란 60구','https://www.11st.co.kr/products/9780016163',13800),
('2051565e8080587666e19dd5ecb21593','(신선집중) 한상궁김치 겉절이 2kg / 출고당일생산','https://item.gmarket.co.kr/Item?goodscode=1798110680',10050),
('126133525899899b41cb2d9b7258d753','듀엘 여성 벨벳 카라 패딩 점퍼 (L261PSG007)','https://m.ssg.com/item/itemView.ssg?itemId=1000784577170&siteNo=7008&salestrNo=6005',231600),
('4ccc8fbc460183ddfa3e1bedaae096ae','메이크프렘 [12월 올영픽] 메이크프렘 세이프미 클렌징밀크 어워즈 한정기획 (리필200+PDRN밀크21ml+클렌징폼30ml)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001004141',21900),
('07e39fef45e5fe3360939f7589a8097c','노스페이스 NJ1DS75A 남성 1996 레트로 눕시 다운 자켓 BLACK','https://www.musinsa.com/products/7553729',377100),
('e5ce32849eae3f4e7e6e5a3802613ba3','쁘리엘르 [15%쿠폰 찬스] 높은 재구매율 퐁신퐁신 17컬러 유어메이트 워싱 차렵이불 올인원 풀세트','https://ohou.se/productions/2636441/selling',24900),
('260b6f42ec44af3e06a5366f2a67346f','[에머이] 소고기 쌀국수 키트 (2인분)','https://www.kurly.com/goods/5073094',10620),
('27ab932532633ca22fcdc1c6902b72d7','마음의 어휘력 · 조아란, 권희, 이정윤 저','https://www.yes24.com/Product/Goods/195028168',15120),
('9f5e19eb82029053d7a99f5b4b11ee36','라렌느라렌느 모달 스킨 요술티셔츠 패키지(4종)_667105','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F696768044',30940),
('c8a4c06bf2499af544e90dbcc055573c','유동 번데기 통조림, 280g, 6개','https://www.coupang.com/vp/products/9279002308?itemId=19863087475&vendorItemId=87992008700',10290),
('5ecd4b4348156e173cd16a967a0e8ba4','파마그 그릴레타 IM8 10V HH 10단계 고정형 고수분 스파이럴 반죽기 11.5L','https://www.11st.co.kr/products/9754922342',2691700),
('a53b2c0f2fc5e917d70e1a24e9c9669b','(어스본) 어스본 태엽북 베스트 골라담기 (2권이상무배)','https://item.gmarket.co.kr/Item?goodscode=4929413168',24750),
('fccb84d40ce16f01afc1f1f4799f6aa8','에르노 아멜리아 여성 패딩 점퍼 PI0505DIC 12017Z 1985','https://m.ssg.com/item/itemView.ssg?itemId=1000709696090&siteNo=6009&salestrNo=1017',804420),
('4823811e61b87b52fe582b77fb54638e','에스네이처 [어워즈7일특가/4년연속수상/수분천재크림] 에스네이처 아쿠아 스쿠알란 수분크림 60ml더블기획(+10ml+세럼10ml)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001003698',21500),
('ec865acb6c1ba5aa2092c4a8db020e87','노이즈 빈티지 시어링 하이넥 퍼 봄버 자켓_[CHARCOAL]','https://www.musinsa.com/products/7173001',124000),
('23da224de75a6230993ec8e22d000e6b','크라운퍼니쳐 [오늘의집 단독] 노아 06 빅서랍 수납침대 프레임 SS/Q 매트선택','https://ohou.se/productions/1786951/selling',109000),
('721dcf8710a1966f2f0ba5fef1dc14a3','[도제식빵] 촉촉한 생식빵 2종 (택1)','https://www.kurly.com/goods/5109945',5990),
('0ab35def8dc47271428bf46724dacbff','공부의 종말 · 로랑 알렉상드르, 올리비에 바보 저/조민영 역','https://www.yes24.com/Product/Goods/199833174',19800),
('e6cc0ab544234ac990711759f0a87507','로즈맘 겨울 인기상품 빅사이즈 니트 티셔츠/밴딩 바지/가디건/조끼/자켓/점퍼/패딩/잠옷/엄마옷/마담/의류','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=B343941465',13100),
('eb27f0117cbb6092a3b90e33f19b3061','펜맥스 유성매직 108, 흑색, 12개','https://www.coupang.com/vp/products/8813876417?itemId=25679485818&vendorItemId=83421711559',4600),
('fba859da10adf71eff1c7052457938a4','아몬드브리즈 오리지널, 190ml, 24개 + 언스위트, 190ml, 24개','https://www.11st.co.kr/products/5821578637',27900),
('4b004d2ed41205e51d5977db479bdf09','송지오 시그니처 테이퍼드 데님 SH2PT920BK','https://m.ssg.com/item/itemView.ssg?itemId=1000647907325&siteNo=7008&salestrNo=6005',299600),
('717dc42ac138ca467a1ee47a8d276793','바이오더마 [인보라 PICK] 바이오더마 시카비오 포마드 100ml 더블 기획','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001002235',42800),
('1edf2a03ca49ffdb6a80299d5e2b6d99','뉴발란스 NBPDGF717B / U530JPB (BLACK)','https://www.musinsa.com/products/7276916',139000),
('a53d240bb8739f327d392f12804f0de7','데일리리빙 [오늘의집 단독] 드레스덴 조야패브릭 호텔식 침대프레임 SS/Q/K/LK/CK','https://ohou.se/productions/2352818/selling',199000),
('568d9c062a1765fe45910a1d5bb6410c','[석관동 떡볶이] 오리지널 떡볶이 1봉/2봉(택1)','https://www.kurly.com/goods/1000102474',10400),
('b673d574719c742ddbac1d497959de6c','세네카, 오늘을 빼앗기고 있는 당신에게 · 루키우스 안나이우스 세네카 저/하와이 대저택 편역','https://www.yes24.com/Product/Goods/192474512',16200),
('f8d4f177ec838cfac82955764bb26f35','(옵션선택) 해태 버터링 4개 골라담기 (골드/초코/황치즈)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F641453099',14320),
('43dbffc6d21888368d6cb9256c88ee76','로멀리 고탄력 바지 허리 고무줄 밴드 10mm, 1개, 화이트','https://www.coupang.com/vp/products/9265786492?itemId=27295894256&vendorItemId=94262469882',3900),
('308482dd902a23a4ec5c3cbfbfa1392c','바람막이','https://www.11st.co.kr/products/9758891961',4350),
('b1b4572ca5b65555dbbbaf8cbf406c32','(준성담X크록스 Last Chance)본사 공식 바야밴드 바야 클래식 클로그 플랫폼 라인드 털크록스 베스트모음','https://item.gmarket.co.kr/Item?goodscode=2191515947',27830),
('bf1df9508072c8f4d258e584dac6e426','라디오사 14K 귀걸이 LK14SJ-1814E','https://m.ssg.com/item/itemView.ssg?itemId=1000261794545&siteNo=6004&salestrNo=6005',666640),
('e9e3e6684503cec75dc82c1fdfcf33b8','토리든 토리든 다이브인 저분자 히알루론산 세럼 50ml 어워즈 한정기획(+리필50ml*2+세럼20ml*2+인텐시브크림20ml)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001005333',35200),
('d6f1bb5f5faa1fc6822c2407634a855a','뉴발란스 NBNPG41033 / UNI 플라잉77 슈퍼라이트 후드형 헤비 구스다운 (5컬러)','https://www.musinsa.com/products/7481180',399000),
('d62cf80a54e237c9f43d486b8dceceda','바스포르 [오늘의집 단독] 로우슬립 저상형 침대프레임 MS/S/SS/D/Q/K/LK (높이선택)','https://ohou.se/productions/2093235/selling',59000),
('8787e8c0cd0bf7e6460b3c5a31ad151a','[My little recipe] 안동에서 올라온 전통찜닭 (2인용)','https://www.kurly.com/goods/5049405',15984),
('ef8386a552bd36c01a3ebd56821c1adc','데미안 · 헤르만 헤세 저/전영애 역','https://www.yes24.com/Product/Goods/176787',7200),
('fe78325b8880a4ed38326159aea795a7','귤이랑농장 귤 10kg 중대과 L-2L 초고당도 입점기념 100박스한정','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F739773231',7550),
('783175f025c47d53c625cbe5e766dcb7','그레이거 스프레이 앞가리개, 1개','https://www.coupang.com/vp/products/6840740889?itemId=16265872723&vendorItemId=83458665681',2570),
('738be445a6578ca2259466fa3b915739','[삼다수] 무라벨 2L, 12개','https://www.11st.co.kr/products/9222277381',14120),
('ebffbf97349366c2c79ce12ebb4e6b79','비비고 왕교자 1.05kg 2개 + 김치왕교자 1.05kg 1개','https://item.gmarket.co.kr/Item?goodscode=4661595671',23900),
('656df71f526a20bd845fee6a2b4e258c','몽클레르 [해외직구] 27SS 몽클레어 ALTIVE 알티브 스노우 부츠 화이트 4H000 10/N200921E','https://m.ssg.com/item/itemView.ssg?itemId=3000816888488&siteNo=6004&salestrNo=6005',699000),
('7c492074f84d2f40f7ea98fccde98ae0','오호라 [컬러네일영양제/SNS핫템] 오호라 시럽 네일강화제 15ml 23colors (밀크/워터/글레이즈드)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000000251335',16200),
('f733a1cce8c105f6831ce43e1c6b81fe','레이브 Striped Hairy Knit VK6WPA75_2color','https://www.musinsa.com/products/7603828',94400),
('034c37ebecd1d4f0d6f372052c745a24','라벨라코 [오늘의집 단독] 엔비 타올 스트라이프 포인트! 워셔블 층간소음 논슬립 실내화 룸슈즈','https://ohou.se/productions/2715483/selling',9900),
('495cbdddbaa0aff35fb2f9c5b655ee28','[그래놀라 하우스] 그래놀라 300g 6종, 택1','https://www.kurly.com/goods/5063596',12150),
('ba75d5b4d3730ffe30e9cc28cbc3ff49','매거진 조이 Vol.4 : 이런 영웅은 싫어 · 삼촌 글그림','https://www.yes24.com/Product/Goods/203937893',22500),
('7548054f218cf4b738ed8ec1a9a50cec','하얀티슈화장지 천연펄프 30m 90롤 3팩세트','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F679581706',25640),
('5188898e741816c66f4cf47ba86acbb4','디케이켈슨 광폭 경량 와이드 몽키 스패너, 1개','https://www.coupang.com/vp/products/9468100291?itemId=28154246505&vendorItemId=95109500724',3350),
('27493ecb9a84030e586e64e839b65d91','서울산전 노출형 분전반_4회로4분기/30A세트','https://www.11st.co.kr/products/2481842743',41400),
('8abd17865932dce14fa713c650f8beef','(김가네)본사배송 감자탕5kg(9-10인분)/국내산 돈등뼈/실온보관 (라면사리1개+겨자2개 증정)','https://item.gmarket.co.kr/Item?goodscode=2214017847',17400),
('299bc433ec34f780ced6b86567e32aa5','코치 시드니 숄더백 골드블랙 CFP00','https://m.ssg.com/item/itemView.ssg?itemId=1000895619445&siteNo=6004&salestrNo=6005',352400),
('3cf0dc3e7e6fc2e390fa27a4c69f1a26','정샘물 [1위 쿠션/어워즈 기획] 정샘물 에센셜 스킨 누더 쿠션 (미니블러+BB 5ml+퍼프2p)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001005457',38400),
('23a8291ec5343b7ebdfbf4d6f0a57a1e','디스이즈네버댓 PERTEX T Down Jacket Black','https://www.musinsa.com/products/7438393',195300),
('900bffa9de32e3d917bb335b62021f2b','코튼리빙 [오늘의집 단독] 13만리뷰!! 10장세트 40수 코마사 호텔컬렉션 200g 수건 타월','https://ohou.se/productions/345755/selling',34900),
('a3c0946e304e991740cda5d7e26e7f7f','365일 세계 미술관 도슨트 투어 · 최상운 저','https://www.yes24.com/Product/Goods/199210724',25200),
('9c159e4e7183de0b0b939bba71fe793a','스파클생수 2리터 30병 무라벨생수','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=B585569240',13280),
('4c8ffe8af4d41a12892690f7b6b75b65','fmgt 디자이닝 아이브로우 오토펜슬, 05다크브라운, 1개','https://www.coupang.com/vp/products/1277627398?itemId=9987067404&vendorItemId=77270131869',2840),
('180dd75ef04c56533bc8bf5fbfb1352f','헬로엔요 플레인 200ml, 48개','https://www.11st.co.kr/products/9236258422',18900),
('e1d04aed5d054d82f7903fef6334e820','오리온 초코파이 48P 1872g(1박스)','https://item.gmarket.co.kr/Item?goodscode=2242561796',13900),
('186e163e04e27f996266c0793e0dcb9c','스톤아일랜드 [해외배송] 스톤아일랜드 유틸리티 재킷 L2S154100035 S0442 V005R','https://m.ssg.com/item/itemView.ssg?itemId=1000892145545&siteNo=6004&salestrNo=6005',1386880),
('9c3839e43f67b185b91b5a4cf9c8e708','라로슈포제 [어워즈] 라로슈포제 시카플라스트 밤 B5+ 100ml (+파우치+시카 토너 50ml+히알루 세럼 3ml)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001004805',30750),
('e09c56767cf162267a4a64e02245d20b','레이브 High Neck Boucle Half Coat VW6WHA43_2color','https://www.musinsa.com/products/7604130',286400),
('940ec340b3b8c758d3e924fceb372502','수면밀도 허리 디스크 환자가 만든 매트리스 S/SS/Q/K/LK 미디엄하드 S','https://ohou.se/productions/1590911/selling',299000),
('f23b5617916f99d2a6850d3e396e0a17','쇼펜하우어 인생수업 (30만 부 기념 개정증보판) · 아르투어 쇼펜하우어 저/김지민 편','https://www.yes24.com/Product/Goods/125085536',15750),
('9120b853775624b6446fb868138b54a5','(신선집중) 고당도 감귤 10KG 중대과 (L~2L) 맛없으면 무료반품','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=A564284718',8820),
('b13e67021f0b4b05196d202c11a81510','에버리즈 편한 노벌크 허리띠 남성 버클없는 벨트','https://www.coupang.com/vp/products/9749108722?itemId=29190602627&vendorItemId=96111601389',5480),
('e9bfee2aa77f077700e818b81760ffb1','피오르드 2025 토목기사토목산업기사 대비 핵심시리즈 2 측량학','https://www.11st.co.kr/products/7575790017',21600),
('ebd74ffc23b833ad491d5e012d4fd0ef','마데카크림 에이징포커스 50ml 4개+15ml 2개+사은품(체험분1ml 10매+토닝30ml)+기프트박스_스타배송(판)_BB','https://item.gmarket.co.kr/Item?goodscode=4640902364',38910),
('5557619b2a2687b67fb0c583a7818892','제로스트릿 [신세계단독] 르제로 울 더블 코트 / 블랙','https://m.ssg.com/item/itemView.ssg?itemId=1000889407084&siteNo=6009&salestrNo=1013',176540),
('1c8e0352b34a16621c6f3573c83bf035','일리윤 [6년연속1위]일리윤 세라마이드 아토 로션 어워즈기획(600ml+334ml기획)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001005421',25000),
('9927bc8fbfaeeb54093b173fa88831cd','오픈야드(오와이) WRAP SHORT COAT - BLACK','https://www.musinsa.com/products/7218772',177650),
('245e0440bf8942f0063d7b0ea7b5dc91','드파인 [오늘의집 단독] 하이랜드 루프 사이잘룩 러그 9size','https://ohou.se/productions/3316539/selling',79000),
('a1f4cdfb4526af0f1a36190972f58dec','트렌드 코리아 2027 · 김난도, 전미영, 최지혜, 권정윤, 한다혜 저 외 8명','https://www.yes24.com/Product/Goods/195842609',19800),
('c9c2b73e82234fd8ac610e77feb86209','(신선집중) 대패 삼겹살 총 2KG (1kg+1kg)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=D488130214',15900),
('614680f33337a79056a4aeb2a86ab7e6','더스윗 양키캔들 캔들워머용 할로겐전구 35W 2p','https://www.coupang.com/vp/products/8745316669?itemId=25418482845&vendorItemId=92411714894',2940),
('64504cdf12a9d1dc9ea85b80558c90b6','컬쳐랜드 상품권(모바일문화상품권) 5만원','https://www.11st.co.kr/products/9315309544',47400),
('b150e40113205eba5b2dcb37ec0c932b','임성근 조리기능장 의 뼈없는 갈비탕 800g X 10팩','https://item.gmarket.co.kr/Item?goodscode=4525525657',39300),
('eadaca94a0e1366c2506babe1397c82a','폴햄 내가아는 모든핏 사방스판 히든밴딩 전체밴딩 와이드/스트레이트/테이퍼드/베럴 사계절 8종택1','https://m.ssg.com/item/itemView.ssg?itemId=1000750769623&siteNo=6009&salestrNo=1010',20720),
('739df66520a768141b4ef035dfbdb721','아누아 [어워즈 수상] 아누아 피디알엔 히알루론산 캡슐 100 세럼 30ml 더블 어워즈 기획 (+크림 30ml +마스크1매)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001004697',27450),
('93133b3b46cdb138d3d30d85ddd03ac7','레이브 Hair Fur Half Jacket VF6WJB25_3color','https://www.musinsa.com/products/7604553',206400),
('ae742bf24f2c45a3afca869967e1403a','쁘리엘르 [15%쿠폰 찬스] 15mm 롱파일 부드러운 자카드 발매트 주방매트 욕실 현관 러그 18종','https://ohou.se/productions/2868834/selling',9900),
('e2a944797d381431575dd7fa9a28c7fd','2027 큰별쌤 최태성 시대별 기출문제집 한국사능력검정시험 심화(1·2·3급) · 최태성 저','https://www.yes24.com/Product/Goods/202621795',17730),
('3016250fc503d29ab403c3df22e6bcbc','겨울인기신상 브이컷 26FW 울혼방 히트온 소프트웜 풀오버 4종','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F652682981',45020),
('347b91d494682e627b6ba5051fbb7326','코멧 베이직 스틸 페이퍼 클립, 500개입, 2개','https://www.coupang.com/vp/products/8098776003?itemId=22900434572&vendorItemId=89934950274',5420),
('99dd2886a4cee6bce6dccec1a65ddb80','토비메모리 비비드 접착식 포토앨범 블랙 15매 1개 (흑색내지)','https://www.11st.co.kr/products/3453493625',10680),
('ff0e71536136e6663e9c7ccab08c2c5d','명장 김치찌개김치찜 (250g) 10개입','https://item.gmarket.co.kr/Item?goodscode=3912444095',20440),
('e6d5ca4e4418c95016378e82c7d7e5b4','커버낫 씨빅 RDS 숏 푸퍼 블랙 CO2504DP01BK','https://m.ssg.com/item/itemView.ssg?itemId=1000732695244&siteNo=6009&salestrNo=1004',106370),
('1769c6f9daaa9f8dde7ef208e6ca8b38','홀리카홀리카 [NEW 젤테일]홀리카홀리카 마이페이브 피스 아이섀도우/젤테일/피스 밤','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001005367',4900),
('f2193787162fff91b725552d28fd503a','디미트리블랙 [10주년기획] © 모두의 DIVO® 구스다운 자켓_ 3 COLOR','https://www.musinsa.com/products/7487038',199900),
('aadd6f8889dbeceb5e4fc4aa35e51f25','고소한 땅콩맛 영화관 버터구이 몸통오징어 200g (7~10미)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F579989294',9670),
('eb8275b10f44821b7ead1bb8adebe460','코멧 키친 스테인레스 찜기 소형, 22.5cm, 1개','https://www.coupang.com/vp/products/6976737267?itemId=22683258432&vendorItemId=89719197361',3540),
('a3d7b0958bd5d76d8bf680db6e38638d','도브 뷰티너리싱 바디워시 1L 2개+샤워볼','https://www.11st.co.kr/products/9000566970',15900),
('e88cb48f6c1b8132135185a4de41a782','베네통 니트 집업 베스트 BAKVA156','https://m.ssg.com/item/itemView.ssg?itemId=1000724291924&siteNo=7008&salestrNo=6005',119000),
('d99092106857fd3da67756f7a74ab60d','웰라쥬 [2026어워즈] 웰라쥬 리얼 히알루로닉 블루 100 앰플 75ml 더블 어워즈 한정기획(+리필+크림+PDRN원데이)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001005467',32900),
('042ce5c64f570cc678a8c4b5715fa6d5','헬리녹스 웨어 이클립스 팩 다운 베스트_Black','https://www.musinsa.com/products/7348297',342000),
('f4ef5cb5d74a9c27fb533589e36578a4','맥심 모카골드 마일드 210T','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F454303287',29400),
('782a1bfacfa75a7e6d9825d97402c5b0','코멧 알뜰한 개별포장 대나무 젓가락, 1개입, 200개','https://www.coupang.com/vp/products/7355986019?itemId=18940385455&vendorItemId=86066878227',5170),
('1280c9f050edba9308b4615db031549c','[카드10%+선물] 마크 존스가 말하는 영적 퇴보와 배교','https://www.11st.co.kr/products/8471472323',14400),
('c5f3e7fbb279c9f01eae3b92aa0e8d07','악당 칸쵸 54g x 10개','https://item.gmarket.co.kr/Item?goodscode=4628815005',8700),
('866b01c18316e87d12ae3aa6cd7f4b48','캠퍼 [캠퍼공식] 26FW 여성 펌프스 Kora K201799-001','https://m.ssg.com/item/itemView.ssg?itemId=1000723798054&siteNo=6009&salestrNo=1004',265680),
('c1838f675bbd76255bffb1c6acf11c01','코링코 [2026 어워즈 1등 속눈썹] 코링코 톡톡하라 노글루 속눈썹 20종 택1','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000000213569',14900),
('b398c0271301c60fe25dd1fb4d8a3dce','비레디 트루톤 커버로션 24H + 트루톤 립밤 + 퍼프 2매 + 추가증정','https://www.musinsa.com/products/8013733',36780),
('08df5f57deacc8692a1a312d2a8436a5','(신선집중) 프리미엄 미국산 우삼겹(3초구이 샤브용) 250g x 6팩 (총1.5kg)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=A632110600',19500),
('2ced283fa10e83df4c1659a2cb42b4d5','에너자이저 리튬 코인 건전지 CR2025, 2개입, 1개','https://www.coupang.com/vp/products/7820122326?itemId=23784278649&vendorItemId=90970488933',3050),
('2cc5e3d5d2a9c00cb231e86e6befa181','[월튼키즈][15%+20%+3장이상4%]겨울 홀리데이룩 추천 티셔츠/팬츠/상하복외 겨울파격특','https://www.11st.co.kr/products/292822383',5870),
('d11ff71f9b88852f60c3e2cbf10f8bd7','SOOM:숨 천연펄프 각티슈 250매 9각 든든한 대용량 벌크형 9개입 가성비 끝판왕 미용티슈','https://item.gmarket.co.kr/Item?goodscode=1988376377',9880),
('726ef98cccee1e846feabeaa3cda12e4','barbara 바바라 노와이어 도트레이스 풀컵브라 (BK)','https://m.ssg.com/item/itemView.ssg?itemId=1000624103367&siteNo=7008&salestrNo=6005',44000),
('9d574ec1f403d02dceee5b2df6ab7c11','비플레인 [12월올영픽/클렌징1위]비플레인 녹두 약산성 클렌징폼 160ml 어워즈 기획 (+폼 20ml+밀크밤 3ml*3)','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001003985',24900),
('fad62dce98aba8022cb5b80ac87d0461','엘무드 테칸 램 시어링 무스탕 자켓 다크 브라운','https://www.musinsa.com/products/7034090',990000),
('b3483fa6700a95b17461ff0fd070ab59','오리온 초코파이 48P 1872g(1박스)','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=C433915997',16640),
('922c677f75279d7c3dd7a5afef8154b2','하리오 V60 종이필터 02 화이트 VCF-02-100W, 100개입, 1개','https://www.coupang.com/vp/products/8409997318?itemId=24316014768&vendorItemId=3000191132',4100),
('d6a4ad292e24075be219585523597241','유비엠 UBM 스모크오더컨트롤 946ml 담배냄새 제거제 탈취 수성','https://www.11st.co.kr/products/8303015417',25200),
('1b2d397f00c9211a2c5009073ebd2d0b','(연말특가/어린이선물) 레노마키즈/페리미츠 FW 겨울 아동의류 BEST 인기상품 맨투맨/니트/기모팬츠/점퍼','https://item.gmarket.co.kr/Item?goodscode=4838686905',12670),
('f9e95e73274b611773ab13c20a9729d3','지금이야 24K 순금 999.9 포나인 금테크 골드바 3.75g','https://m.ssg.com/item/itemView.ssg?itemId=1000618242195&siteNo=6004&salestrNo=6005',723930),
('4c0e91ff08140121469cdc86d09e74e2','어노브 [5년연속1위] 어노브 딥 데미지 리페어 헤어 마스크 (트리트먼트/헤어팩) 320ml 더블/듀오 기획','https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do?goodsNo=A000001005235',29800),
('690668e161b30d8959fc519f1d27cc4d','파이브바이브 2PACK 피팅 레이어 립스틱 (5color)','https://www.musinsa.com/products/7742446',31500),
('69bd8c0683440ca3af3604077bb5b53c','(신세계센텀점)26년겨울신상품26C19-808-0607(CR)BI뽀글이귀달이모자 (정상가75000)3컬러 택 1','https://itempage3.auction.co.kr/detailview.aspx?ItemNo=F650645102',29960),
('40e87662dc8b4c83fb1a0d38a65baa26','리프트 버티컬 무선 블루투스 저소음 마우스 손목보호 인체공학 아이패드 맥북 갤럭시탭 노트북 호환 병행','https://item.gmarket.co.kr/Item?goodscode=4215552486',67070),
('38fb3631b074f8e3695915ba91f418ed','26FW Charlize 울 핸드메이드 체크 코트 (3 COLORS) [런칭 가격 199,900원]','https://www.gsshop.com/prd/prd.gs?prdid=1130819777',159900),
('55ad631f4fc19c3bc35b45d0ebd9f323','일본어 상세페이지·번역·디자인 (큐텐·라쿠텐·아마존)','https://kmong.com/gig/401208',5000),
('8b1f82082db4e026c938fb7262a657d0','뮤지컬 〈레베카〉 · 충무아트센터 대극장','https://nol.yanolja.com/ticket/products/26013993',90000),
('4eb39b010cb8cf69038a9ca75ce842d3','앤커 사운드코어 P31i 노이즈캔슬링 무선 블루투스 이어폰 D1202','https://item.gmarket.co.kr/Item?goodscode=4620949305',29030),
('c37fc3d90ecc3d0fa0c6ae930892095f','26FW Plin 윈터 브러시드 울 와이드 팬츠 (3 COLORS) [런칭 가격 79,900원]','https://www.gsshop.com/prd/prd.gs?prdid=1135282065',69900),
('4be62c0a21580f318b9187bf1fd77beb','스마트스토어 이용정지·판매금지·상표권 소명 대행','https://kmong.com/gig/829779',30000),
('1f57ce1f1e665dc28581bc7ab42956b2','뮤지컬 〈황홀한 그림자〉','https://nol.yanolja.com/ticket/products/26017658',50000),
('65939d664f16377b221a4d054ea00507','대구간송미술관 특별전 〈겸재 정선〉 · 대구간송미술관','https://nol.yanolja.com/ticket/products/26011790',14000),
('960f411e012be27c3c994840cc203133','(현대홈쇼핑)삼성공식파트너 JBL GO5 미니 가성비 블루투스 스피커','https://item.gmarket.co.kr/Item?goodscode=4850477434',45900),
('ff45ed756c371c394ba4391489c81213','26FW Madison FAUX 스웨이드 스커트 (2 COLORS) [런칭 가격 69,900원]','https://www.gsshop.com/prd/prd.gs?prdid=1126062564',59900),
('d7baea9379d9c5c307e5dd75312d2da7','AEO 중국 최적화 세팅 서비스','https://kmong.com/gig/707152',1100000),
('8beb368e0e702cb542acfa598dee6f65','창작가무극 〈신과 함께_저승편〉','https://nol.yanolja.com/ticket/products/26017564',50000),
('0a2551277bb743103a7861d7db25f102','［롯데뮤지엄］사랑을 담아, 미셸 들라크루아 드림 · 롯데뮤지엄','https://nol.yanolja.com/ticket/products/26016196',13000),
('ea2e6d80066f03fef4cd500686a84ea7','인텔 CPU 코어 i5-14세대 14400F (랩터레이크 리프레시) (벌크 병행)-CNE','https://item.gmarket.co.kr/Item?goodscode=4924101192',153810),
('d9d8edf9edf3281d2f5924c46f287f27','26FW NEW Angela 캐시미어 홀가먼트 하프슬리브 터틀넥 3종','https://www.gsshop.com/prd/prd.gs?prdid=1128329431',79900),
('9ed9ac19cf0d89ac7840eec7a44627ac','음식 제품 컨셉 스타일링·촬영 서비스','https://kmong.com/gig/374548',30000),
('a2ccc8bfb3ebbfcd20181646ecf534f4','뮤지컬 〈미세스 다웃파이어〉 · GS아트센터','https://nol.yanolja.com/ticket/products/26014015',90000),
('eddea02f28fe84aed3f286e5e6292f6a','(빅세일2.9만특가)일월 블랙 그라나이트 원적외선 탄소매트 싱글','https://item.gmarket.co.kr/Item?goodscode=3147066042',29200),
('bc6c67eb7f13635cff91278d1ff235f5','26FW Parker 코튼 코듀로이 베스트 (2 COLORS)','https://www.gsshop.com/prd/prd.gs?prdid=1126059701',69900),
('eccda780324a8617fadcc2c9fb7b8e39','전단지 디자인과 인쇄 서비스','https://kmong.com/gig/398496',34000),
('5ee3f637b825f1d86d3c7f9a152400e0','뮤지컬 〈오페라의 유령〉 40주년 스페셜 시즌 · 블루스퀘어','https://nol.yanolja.com/ticket/products/26013995',90000),
('a55304e3a5d5864f4cb406c714fa4980','HP 16-WF0092TX ga0184tx 인텔 코어5-120U/ 16GB/ 512GB/ 2K OLED/ FREE-DOS','https://item.gmarket.co.kr/Item?goodscode=4652789907',2300040),
('34fc2cd2e11d93fa15cd8fc6bf8a7e19','26FW Nadine 어텀 링클프리 라운드 턱 스커트 (2 COLORS)','https://www.gsshop.com/prd/prd.gs?prdid=1118687009',69900),
('6b3be01cd925732c6e8cf84f44f2bfe5','감성 명함 디자인과 인쇄 원스톱 서비스','https://kmong.com/gig/451721',22000),
('6bc0032494a31f488d3d2837001b33a9','뮤지컬 스위니토드 10주년 · 디큐브 링크아트센터','https://nol.yanolja.com/ticket/products/26014509',80000),
('c054bd24c2025712374856bcb6e78d5a','스페인 미술 500년: 빛과 어둠의 연대기 · 예술의전당 한가람디자인미술관','https://nol.yanolja.com/ticket/products/26012277',14000),
('1b93becdc08c728aa9dc72dfc9969c81','삼성전자 갤럭시탭 S10 플러스 WiFi전용 256GB 최종 97만대 + 문스톤그레이','https://item.gmarket.co.kr/Item?goodscode=4686012279',1100000),
('f6034f2b5de6d32f824a6774afba348e','아토베리어365 크림 80ml 3개','https://www.gsshop.com/prd/prd.gs?prdid=1018874797',74250),
('6392f9dadd07a0d385fbcbda653d033b','호스팅 포함 홈페이지 제작 서비스','https://kmong.com/gig/786575',50000),
('1688c95b6771502454d86420bd27b93a','뮤지컬 〈여신님이 보고 계셔〉 · NOL 유니플렉스 1관','https://nol.yanolja.com/ticket/products/26014511',55000),
('84b0d9e31d08085d458baba56207ceeb','카카오프렌즈 얼굴형/조약돌 손난로 보조배터리 5000mAh 1+1 기내반입가능','https://item.gmarket.co.kr/Item?goodscode=4565280505',52920),
('1fe5cb488e34f94dd068b82885b0f988','[데일리케어]현대약품 맥주효모 로즈PDRN 샴푸 1L 1개+브러쉬 앰플 80ml 2개 (정가 130,000원)','https://www.gsshop.com/prd/prd.gs?prdid=1142494152',34900),
('a1e13813a8a7ed5f294e75bf75c52ed0','상세페이지제작 기획부터 디자인까지 해 드립니다','https://kmong.com/gig/820860',99000),
('c181cd0123f5ba455f00f7898f453f53','뮤지컬 〈아가사 AGATHA〉 · NOL 서경스퀘어 스콘 1관','https://nol.yanolja.com/ticket/products/26015729',60000),
('8d66786a9bc24a094cea6c7323e56b4a','1+1 밸류엠 PD 22.5W 고속충전 C타입 케이블 일체형 미니 보조배터리 10000mAh 갤럭시 아이폰 기내반입','https://item.gmarket.co.kr/Item?goodscode=4737160469',26880),
('0de53d87169b2bc666d69e0944aac255','[정가 60,000원] 1 + 1 + 1 메디플라워 대용량 더 콜라겐 링클 크림 250ml','https://www.gsshop.com/prd/prd.gs?prdid=10733338',14900),
('9f6b91330f4ec486e750e91d29e82bc6','스마트스토어 가격비교 원부 매칭 해제 서비스','https://kmong.com/gig/700767',150000),
('fc428ee2bd6603f5b5155fe58c06de5a','뮤지컬 〈시카고〉 · LG아트센터 서울','https://nol.yanolja.com/ticket/products/L0000150',80000),
('ce2c4341533c05dc97eec36cde233db7','로지텍코리아 리프트 버티컬 무선 블루투스 인체공학 마우스 국내정품 LIFT','https://item.gmarket.co.kr/Item?goodscode=2560451704',84510),
('64eafb9390f63e9e548c83890a9c05ad','[GS ONLY] 설화수 탄력크림 EX 75ml 기획구성','https://www.gsshop.com/prd/prd.gs?prdid=1116221486',121500),
('b652ba850fed7be6f63d50015fc5a226','크몽어워즈수상ㅣ심플로고ㅣ빠른로고제작ㅣ기업 CIBIㅣ명함','https://kmong.com/gig/711193',77000),
('c1970e10d6cd64c8c11ec34cb7d99526','뮤지컬 〈겨울왕국〉 한국 초연 · 샤롯데씨어터','https://nol.yanolja.com/ticket/products/26007416',90000),
('06d5643ecbcf1b77f72c68aa266b7af2','티보 에렘: 어느 마법 같은 하루 · 그라운드시소 한남','https://nol.yanolja.com/ticket/products/26015953',20000),
('b3377ff0a6bab1f2619f4b69876c2c17','쿠쿠 10인용 IH전기 압력밥솥 그레이스 화이트 CRP-JHPNL1010GPS','https://item.gmarket.co.kr/Item?goodscode=4389630351',279280),
('8586a40b17ebb1eaa450a22a39aaac00','[GS단독][빅] 엘로엘 파데프리 플러스 옐로우 빅 선쿠션 25g 본품2개+리필2개+클렌징티슈+퍼프2매 증정','https://www.gsshop.com/prd/prd.gs?prdid=1121830376',64710),
('4d0400ccf008cc2be861b09aa1134cc9','로지텍코리아 로지텍 MK295 SILENT 무선 키보드 마우스 세트 +키스킨포함','https://item.gmarket.co.kr/Item?goodscode=4212501999',44900),
('835559e72cf0abae9b3640f05c9056c3','빠르게 멋진 인쇄물 디자인해 드립니다.','https://kmong.com/gig/38814',35000),
('7dfe26fc20f53d4feafa11749731399c','77g 베베앙 고평량 로얄 플러스 물티슈 70매 20팩 캡형','https://item.gmarket.co.kr/Item?goodscode=3383368133',17470),
('f0a5a13680a2fa7e8dcb4266d7310383','N사 지도 노출 최적화 진짜 해결사와 빠르게 진행하세요','https://kmong.com/gig/260676',300000),
('f714d3d9d55e73dcb3a0382c1cb6d0f0','시그니앙75 오션 70매 20팩 캡형 75g 고평량 엠보 아기물티슈','https://item.gmarket.co.kr/Item?goodscode=3094789285',16900),
('d1d6a7addf9d259f988f63f46ff6b7c4','홈페이지제작+3년연속 크몽어워즈+KBS N 어워즈 수상','https://kmong.com/gig/546924',1100000),
('d69cffb5426ea2d727af39d640137697','75g 고평량 시그니앙 오가든 20팩 캡형 77매 엠보 아기물티슈','https://item.gmarket.co.kr/Item?goodscode=3094794519',19990),
('bbcba32982294ed5d08b59d6ec46907a','결제전 상담문의필수. 로고 or 명함디자인 or 인쇄','https://kmong.com/gig/61158',15000),
('3875d5a88141b8763e035731466a706f','모모래빗 기저귀 8팩 모음전 /12/16(수)~12/17(목) 핫딜 (씽씽팬티/컴포트핏/드라이/드라이썸머/밴드)','https://item.gmarket.co.kr/Item?goodscode=4703543649',65450),
('4fa8280e7584c871c42d062af9aa3d84','100억 투자유치 / IR 전략 설계 컨설팅','https://kmong.com/gig/273161',110000),
('c90eac331f375ca6afbb84845ab3e8fb','82g고평량 시그니앙 블랙라벨 20팩 캡형 엠보 70매 아기물티슈','https://item.gmarket.co.kr/Item?goodscode=3717877195',21900),
('ee23e92555d1f5001fb5266003e7e366','(20%)(기모티셔츠5810원부터)월튼키즈 26겨울독점특가 + 3개구매시 총3천원 추가할인까지+무배','https://item.gmarket.co.kr/Item?goodscode=226919468',9270),
('068f05ac5eb631ca805f39152f191f0b','HiPP힙 유기농 과일 퓨레 히피스 파우치/ 힙분유 1/2/3단계','https://item.gmarket.co.kr/Item?goodscode=3166617361',84670),
('38c3d632732f7560d0cde92fa63ebf5f','NEPA KIDS 네파키즈 남아 레터 맨투맨 세트 KM15953','https://item.gmarket.co.kr/Item?goodscode=4665244788',22100),
('edea70b65107c122b8d525888be9cdbc','한파 아동 부츠 패딩 털 겨울 신발 슬리퍼 털신 키즈 어린이 방한 여아 남아 초등 학생 방한화','https://item.gmarket.co.kr/Item?goodscode=399093558',9300),
('859957b0e85cc0979f466b8baac6a206','(20%+20%) 7740원~이랜드키즈 최대 특가전 신디키즈일로딜로치크 기모티기모팬츠후드티','https://item.gmarket.co.kr/Item?goodscode=2921236819',15640),
('04e0ba0d19be1fa17fde1ec9f97e7d5d','베베쥬 30%할인/겨울SALE 신상 베스트템 상하복 티셔츠 바지 전상품 무료배송','https://item.gmarket.co.kr/Item?goodscode=2899878671',7920),
('39b94320f5ac4fa8ab977e6c979cfb15','(2박스) 하기스 밴드/팬티 기저귀 모음전 +네이버페이 증정 (썸머/보송보송/매직/네이처메이드/맥스드라이)','https://item.gmarket.co.kr/Item?goodscode=3519314941',89900),
('837f9bdc51ced2ab12872c10c6072e89','밀워키 BLTRC18ACCY01 전산볼트 커터 인치 다이스 M18 BLTRC용','https://item.gmarket.co.kr/Item?goodscode=4565349889',78320),
('b4554a2bd64883affece22eaa5cdd723','(6개)불스원 레인OK 프리미엄 에탄올워셔 1.8L +990원 추가 시 2in1 발수코팅세정제 구매가능','https://item.gmarket.co.kr/Item?goodscode=3257209835',13900),
('cead7ccf756af614c13a98d4118e3ef9','벡셀 알카라인 건전지 AA AAA 20알 40알','https://item.gmarket.co.kr/Item?goodscode=2270930805',21250),
('72f6062cac312027ec1e113e535fc0f6','(창고대방출 균일특가) HEAD 헤드 남녀 쿠셔닝 운동화 러닝화 4종 26시즌 홈쇼핑상품 정상가 129000원','https://item.gmarket.co.kr/Item?goodscode=4905218121',38980),
('f1406da74204d6e217bc24422fe17122','(1+1행사)(NEW)불스원샷 플래티넘 연료첨가제 5in1 500ML 2종택1','https://item.gmarket.co.kr/Item?goodscode=2217959476',24400),
('00bee8021110b5b97968cda73b71130b','그린화학 흑색 멀칭 PE롤비닐 0.02MMx100CMx200M(평판)','https://item.gmarket.co.kr/Item?goodscode=4651908695',23190),
('8d9ae901abee94a01fc15a5cae3f5ea2','30%할인 + 무배) 모던하우스 크리스마스 홈파티 준비 특가 / 식기 트리 프라이팬 냄비 수저 접시 파스타볼','https://item.gmarket.co.kr/Item?goodscode=2284894330',19790),
('f3702f2b8489c045c465d7decce9d093','레오박스. 투명 리빙박스 3L 부터 60L 정리함 수납함 네오박스 플라스틱박스','https://item.gmarket.co.kr/Item?goodscode=4614240934',32040),
('20746110aa7e8c6335092638c1ac172b','건전지 AA 40개입 최근생산품 모음전(정품 내일도착)','https://item.gmarket.co.kr/Item?goodscode=2503938526',18730),
('7c010a70f03acf3fc0f691b5efca1fa5','4바퀴 프리미엄 접이식 쇼핑카트 핸드 카트 대형 65L 학교 도서관 공공기관','https://item.gmarket.co.kr/Item?goodscode=1964571625',34100),
('d1a8e0704b7fefdc1baa08e889744c5b','해피콜 라이트 IH 궁중팬 30cm','https://item.gmarket.co.kr/Item?goodscode=4922633068',5000),
('01ecb9e9ee9d7020ed6d28c361b0a1fb','해피콜 라이트 IH 프라이팬 28cm','https://item.gmarket.co.kr/Item?goodscode=4922632871',5000),
('33d2419ee06de6bf48845d13fab4798c','해피콜 라이트 IH 계란말이 팬 중형','https://item.gmarket.co.kr/Item?goodscode=4922633098',5000),
('ce59406b7b7e1f3774b75f739d18d6a8','벡셀 AA AAA 건전지 벌크 알카라인 20+20알 총 40알','https://item.gmarket.co.kr/Item?goodscode=3334668579',13910),
('810af5965aba4f2ca4aea021fd246c08','레인OK 메탈그래핀 하이브리드 와이퍼 1개 세트','https://item.gmarket.co.kr/Item?goodscode=3088783857',26200),
('96d723913c5d33ec82ffee180bfe22eb','본사스쿨핏 코튼캔디 원터치 텀블러 370ml 2개세트','https://item.gmarket.co.kr/Item?goodscode=3831703554',27080),
('c5692deed850154f966faf3066e0eae0','써모스 BEST 신상출시 올뉴데일리/마이디자인/캐리핸들/컵앤텀블러','https://item.gmarket.co.kr/Item?goodscode=2554461107',22910),
('1eda76e82e69459f94073a71c2b4b670','(13%+8%할인쿠폰) 테리파머 호텔수건 고중량 180g 10장 수건세트 수건 타올 타월 호텔타올 호텔타월 세면','https://item.gmarket.co.kr/Item?goodscode=1199195638',28120),
('a17ba71fa283ccb6faeec7314ca98442','부산 해운대 블루라인파크 스카이캡슐 탑승권(당일 예약 불가)','https://item.gmarket.co.kr/Item?goodscode=4734014239',45600),
('701330c144c053705f6b0d138cc78742','+12/20(일)+25(금)+26(토)+1/1(금)+|출발확정||당일||영월정선|태백환상선 눈꽃열차타고 겨울여행','https://item.gmarket.co.kr/Item?goodscode=4565470862',56910),
('8d488c469fa342300c918a1f8aeacb4b','칙칙폭폭~ 영월~태백 환상선 눈꽃열차여행(선돌 청령포 장릉 눈꽃열차 황지연못)','https://item.gmarket.co.kr/Item?goodscode=4914485545',42660),
('3f301da0e653662e86d722885262cd47','|강원|순백의 겨울낭만 인제 자작나무숲+낙산사+속초중앙시장 당일 국내여행','https://item.gmarket.co.kr/Item?goodscode=4605953610',35120),
('3eae5d78de815eb5ca0fc131ebf3e4e7','거제케이블카+와현유람선(외도) (~12.31)','https://item.gmarket.co.kr/Item?goodscode=4685959160',32300),
('dcbea2941a07bf43b902552c251a647e','송도해상케이블카 왕복탑승권 12월(12/1~12/31)','https://item.gmarket.co.kr/Item?goodscode=4913663515',12350),
('fe39e839f863a32ee9c340d2ac52786e','경남 통영 케이블카 1회왕복+디피랑 패키지/통영가볼만한곳/여행/케이블카','https://item.gmarket.co.kr/Item?goodscode=4269400423',22040),
('7d916f83adb5ce98ebe2a10d2e881c01','경남 거제 관광 모노레일(예약필수/당일 탑승 불가)','https://item.gmarket.co.kr/Item?goodscode=3594397590',17100),
('df85a84006e3b75cb64b0fc21dd59240','(여수) 미남크루즈 주간해상시티 투어 단품/예술랜드PKG (~12.31)','https://item.gmarket.co.kr/Item?goodscode=4314518384',13680),
('8050a7de70467070094ff57de49a3742','(문자발송) 춘천 삼악산 호수 케이블카 왕복권 남이섬 주중 소인권 기준 공식파트너','https://item.gmarket.co.kr/Item?goodscode=3248952490',12320),
('4b902b846613d2dda9114387961306e6','거제 파노라마케이블카+정글돔/식물원/패키지여행/거제/가볼만한 곳/어린이체험 (~27.2.28)','https://item.gmarket.co.kr/Item?goodscode=4476214728',13300),
('ce0d464de6d87fb2520e35d092b8f361','제주 산방산탄산온천+심쿵혜택 / 제주가볼만한곳/제주관광지/제주온천여행/입장권/제주이색체험/신화월드','https://item.gmarket.co.kr/Item?goodscode=4070756441',6800),
('479d18b51a9f377493f583bf29e04a82','제주 여미지식물원 (+혜택 4종 증정) / 제주도여행 실외관광지 실내관광지','https://item.gmarket.co.kr/Item?goodscode=3739663090',6580),
('b69e029393b80046902a5598b105f924','|G마켓X한브로 PICK| 26/27 오크밸리 스키 리프트권/장비렌탈 세트권/눈놀이동산 입장권','https://item.gmarket.co.kr/Item?goodscode=4908801500',19000),
('70506b17735aecb083ccb71cd0196123','(하이시즌) 이천 테르메덴 풀앤스파 (12/1~3/1)','https://item.gmarket.co.kr/Item?goodscode=4914614139',22050),
('0f205723d461f3e084f42d3b1ebe54fb','|단독특가| 26/27 비발디파크 동계 리프트권/렌탈PKG/스노위랜드/오션월드/불스원 콜라보','https://item.gmarket.co.kr/Item?goodscode=4919939639',36000),
('8cade447e7ffba7add3d931c9188f54a','|공식판매처| 휘닉스파크 리프트권/스노우빌리지/블루캐니언 특가','https://item.gmarket.co.kr/Item?goodscode=4929474012',22790),
('1915cabf33194e822fdbbe26ac866cf8','덕구온천 스파월드 이용권 /워터파크 온천 찜질 스파/2026.12.19~2027.03.01','https://item.gmarket.co.kr/Item?goodscode=4609035268',24370),
('3e7e5531a0e9bdabe92b3487a26707d2','경주 보문호수 위 다이나믹한 즐거움 경주 루지월드/가볼만한곳/놀이공원/놀이동산/테마파크/경주벚꽃','https://item.gmarket.co.kr/Item?goodscode=2933831913',24610),
('0461bd1aebf60653350f733e7ae85a96','26/27 태백 오투리조트 리프트권 장비렌탈권 (개장일~폐장일까지 이용가능)','https://item.gmarket.co.kr/Item?goodscode=4903850000',13400),
('c4e02dc838d4d87231df8676049cc9d6','소노벨 천안 소노호텔앤리조트 오션어드벤처 조식 패키지 워터파크 (충남) 룸온리 온라인 공식판매사','https://item.gmarket.co.kr/Item?goodscode=1931867899',141550),
('e29305b70c6583d0c0c043e5d8295b2d','롯데월드 어드벤처 종합이용권','https://item.gmarket.co.kr/Item?goodscode=4918568502',36580),
('c244a31e79a4f938dcdd90242c0e97d6','팔레드시즈 룸온리/아쿠아리움2인PKG/아쿠아리움4인PKG','https://item.gmarket.co.kr/Item?goodscode=4922632911',74000),
('18a830ab4ed2063ca613655d32501676','모나용평 26/27 리프트권 단품 리프트+장비렌탈(~폐장일까지)','https://item.gmarket.co.kr/Item?goodscode=4910491092',51150),
('93e74e526bc0db37c10f3e6bc93936a0','|강원 원주| 오크밸리리조트 힐스빌리지','https://item.gmarket.co.kr/Item?goodscode=4493037596',93360),
('b1b4f3f6287ba350b8d5b97a48bfa8d1','혜택가 65만원대 l 발리 에어텔 5/6일 림바 바이 아야나 리조트 (조식+편도픽업+여행자보험+웰컴스낵기프트)','https://item.gmarket.co.kr/Item?goodscode=4930610413',655180)
on conflict (id) do update set name = excluded.name, url = excluded.url, price_krw = excluded.price_krw, active = true;
commit;

begin;
create or replace function public.fosej_add_review(p_product text, p_rating int, p_text text, p_request uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); p products; r product_reviews; paid bigint := 0; reason text := 'paid'; t text := trim(coalesce(p_text,''));
begin
  select * into p from products where id = p_product and active;
  if not found then perform fosej_fail('공개 상품을 찾을 수 없습니다.'); end if;
  -- 최종 관리자는 쇼핑몰 상품을 직접 등록하는 계정이므로 상품평을 쓰지 않는다 (본인 상품 후기 금지, 12/28)
  if me.role = 'owner' then perform fosej_fail('최종 관리자 계정은 직접 등록한 상품에 상품평을 쓸 수 없습니다.'); end if;
  if p_rating is null or p_rating not between 1 and 5 then perform fosej_fail('별점은 1~5점으로 선택해 주세요.'); end if;
  if t = '' or char_length(t) > 2000 then perform fosej_fail('상품평은 1~2,000자로 입력해 주세요.'); end if;
  if p_request is null then perform fosej_fail('등록 요청을 다시 확인해 주세요.'); end if;
  select * into r from product_reviews where user_id = me.id and request_id = p_request;
  if found then return jsonb_build_object('id', r.id, 'duplicate', true, 'reward', 0, 'rewardReason', 'duplicate'); end if;
  if exists (select 1 from product_reviews where user_id = me.id and product_id = p.id and removed_at is null) then
    perform fosej_fail('이 상품에 이미 상품평을 작성했습니다. 삭제 후 다시 작성할 수 있습니다.'); end if;
  insert into product_reviews(product_id, user_id, rating, body, request_id) values (p.id, me.id, p_rating, t, p_request) returning * into r;
  if not fosej_rewards_on() then
    insert into audit_log(actor, action, target) values (me.id, '상품평 등록', r.id::text);
    return jsonb_build_object('id', r.id, 'reward', 0, 'rewardReason', 'paused');
  end if;
  -- 남은 가입 보너스 2차 지급(첫 활동 확인)
  if me.pending_signup_bonus > 0 then
    perform fosej_transfer(me.id, me.pending_signup_bonus, '신규 가입 보너스 2차 · 첫 활동 확인');
    update profiles set pending_signup_bonus = 0 where id = me.id;
  end if;
  if exists (select 1 from transfers where user_id = me.id and kind = 'review' and target_key = p.url) then reason := 'already-paid';
  else perform fosej_transfer(me.id, 10, '상품평·의견 작성 보상 · '||p.name, 'review', p.id, null, p.url); paid := 10; end if;
  insert into audit_log(actor, action, target) values (me.id, '상품평 등록', r.id::text);
  return jsonb_build_object('id', r.id, 'reward', paid, 'rewardReason', reason);
end $$;

commit;
