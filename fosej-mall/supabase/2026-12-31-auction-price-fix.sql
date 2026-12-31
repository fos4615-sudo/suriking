-- 2026-12-31 옥션 상품 가격 바로잡기 (이름 속 숫자를 가격으로 읽은 오류 + 12/16 이후 바뀐 가격). 14개 상품의 price_krw만 바꿉니다.
begin;
update public.products set price_krw = 20900 where id = '927b7334ef6ec4d82cc339966541b9e7';  -- 춘천양념 닭갈비 600g x 4팩(총2.4kg)/ 닭다리순살/ 2개 구매
update public.products set price_krw = 49900 where id = '6563d2a4ae1d0fa571e846ef4d672fba';  -- 최초가69900원26FW 울모달 블렌드 시어 터틀 4종
update public.products set price_krw = 54000 where id = '3bbc4733a20b34830c8e3c386198a636';  -- (창고대방출) HEAD 헤드 남녀 방수/발수 방한화 쿠셔닝 운동화 러닝화
update public.products set price_krw = 31920 where id = 'cbb94852438406d4618e8cc5bbf084b3';  -- 라렌느라렌느라렌느 모달 스킨 요술티셔츠 패키지(4종)_667105
update public.products set price_krw = 46000 where id = 'fa5d2f3e48755465f8d699912af490fd';  -- 티뷰/샐리 FW BEST 인기 9950원부터 여성 가디건/원피스/팬츠/자
update public.products set price_krw = 33270 where id = '29a6d4ba66771726db08913d327aca5e';  -- (NS홈쇼핑)정성곳간 뼈없는 갈비탕 800gX8팩35674756
update public.products set price_krw = 19380 where id = 'cc5417348abb4dabf8adba86ec17f2c1';  -- (신선집중) 고기중독 삼겹살 2KG 통삼겹/수육용/구이용 (4kg 구매 
update public.products set price_krw = 22250 where id = 'cb9d9373af37085ef79657663d7d07f2';  -- 금강만두 육개장 630g x5봉/ 부산명물 맛집 / 진한국물과 푸짐한 건
update public.products set price_krw = 28724 where id = '268a988001a3a5f7cc8a7651a7abcac9';  -- (오늘한정 P당.600원대) 캐시10%+GS2천원+2/3구매사은품) 좋은
update public.products set price_krw = 6230 where id = 'f823858e21721b3f1cdaf1e9476384fb';  -- (990원부터/20%추가할인)겨울 한파 두껍고 따뜻한 방한 스포츠 터치 
update public.products set price_krw = 13400 where id = 'e6cc0ab544234ac990711759f0a87507';  -- 로즈맘 겨울 인기상품 빅사이즈 니트 티셔츠/밴딩 바지/가디건/조끼/자켓/
update public.products set price_krw = 14800 where id = '9c159e4e7183de0b0b939bba71fe793a';  -- 스파클생수 2리터 30병 무라벨생수
update public.products set price_krw = 12900 where id = '9120b853775624b6446fb868138b54a5';  -- (신선집중) 고당도 감귤 10KG 중대과 (L~2L) 맛없으면 무료반품
update public.products set price_krw = 23500 where id = '08df5f57deacc8692a1a312d2a8436a5';  -- (신선집중) 프리미엄 미국산 우삼겹(3초구이 샤브용) 250g x 6팩 
select count(*) as fixed from public.products where (id, price_krw) in (('927b7334ef6ec4d82cc339966541b9e7',20900),('6563d2a4ae1d0fa571e846ef4d672fba',49900),('3bbc4733a20b34830c8e3c386198a636',54000),('cbb94852438406d4618e8cc5bbf084b3',31920),('fa5d2f3e48755465f8d699912af490fd',46000),('29a6d4ba66771726db08913d327aca5e',33270),('cc5417348abb4dabf8adba86ec17f2c1',19380),('cb9d9373af37085ef79657663d7d07f2',22250),('268a988001a3a5f7cc8a7651a7abcac9',28724),('f823858e21721b3f1cdaf1e9476384fb',6230),('e6cc0ab544234ac990711759f0a87507',13400),('9c159e4e7183de0b0b939bba71fe793a',14800),('9120b853775624b6446fb868138b54a5',12900),('08df5f57deacc8692a1a312d2a8436a5',23500));
commit;
