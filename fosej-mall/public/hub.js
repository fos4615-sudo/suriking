'use strict';
const HUB_DOMAINS=[['all','전체 분야'],['fashion','패션·잡화'],['beauty','뷰티'],['food','식품'],['living','리빙·인테리어'],['digital','디지털·가전'],['books','도서·문구'],['kids','유아동'],['goods','생활·기타'],['tour','관광·지역'],['travel','여행·숙박'],['leisure','레저·체험'],['home','홈쇼핑·라이브'],['property','부동산·공간'],['service','서비스·기타']];
const HUB_INTENTS=[['all','지금 무엇을 하고 싶나요?'],['refresh','쉬고 떠나기'],['experience','새롭게 경험하기'],['living','일상을 편리하게'],['space','머물 공간 찾기'],['discover','새 소식 발견하기']];
function hubClassify(p){
 const text=[p.name,p.category,p.description].join(' ').toLowerCase();
 const PRODUCT_RULES=[['books',/기출문제|문제집|도서|소설|에세이|매거진|인생수업|트렌드 코리아|산업기사|신화 \d|배교/],['kids',/아동|키즈|유아|아기|태엽북|리코더|장난감/],['beauty',/세럼|크림|앰플|마스크팩|토너|클렌징|쿠션|립스틱|립밤|화장|네일|샴푸|헤어 ?마스크|바디워시|로션|퍼프|아이섀도|속눈썹|선크림|향수/],['food',/김치|삼겹|우삼겹|한우|교자|만두|라면|두유|우유|생수|콜라|과자|초코파이|칸쵸|버터링|햅쌀|쌀 |감귤|귤 |닭|계란|구운란|떡볶이|국밥|곰탕|갈비탕|찌개|설탕|커피|모카|치즈|동그랑땡|밀키트|오징어|샐러드|연어|식빵|브리또|그래놀라|양배추|쌀국수|찜닭|아몬드브리즈|삼다수|헬로엔요|요거트/],['digital',/usb|충전|케이블|sd카드|리더기|건전지|이어폰|노트북|모니터|반죽기|청소기|분전반|스마트폰|태블릿/],['fashion',/패딩|자켓|재킷|코트|니트|스웨터|티셔츠|팬츠|바지|데님|부츠|크록스|클로그|숄더백|비니|모자|브라|팬티|점퍼|조끼|다운 베스트|무스탕|룸슈즈|실내화|귀걸이|캐리어|펌프스|맨투맨|풀오버|바람막이|푸퍼|밴딩|타즈먼|퀼팅/],['living',/이불|매트리스|침대|러그|매트|수건|타월|서랍장|수납|커튼|오너먼트|크리스마스|포토앨범|티슈|화장지|물티슈|젓가락|필터|테이프|배수구|클리너|탈취|제거제|클립|볼펜|매직|슬리브|이어캡|헤어클립|방연 마스크/]];
 const nameText=String(p.name||'').toLowerCase()+' ';
 const productDomain=PRODUCT_RULES.find(([,re])=>re.test(nameText))?.[0];
 let domain=(p.hubDomainFixed&&p.hubDomain)||productDomain||(p.hubDomain&&p.hubDomain!=='goods'?p.hubDomain:null)||(/부동산|아파트|오피스텔|분양|임대|매매|공유오피스/.test(text)?'property':/홈쇼핑|라이브커머스|라이브 방송/.test(text)?'home':/항공|호텔|리조트|여행|숙박|펜션/.test(text)?'travel':/관광|지역축제|박물관|명소|시티투어/.test(text)?'tour':/입장권|체험권|골프장|스키장|서핑|레저|테마파크/.test(text)?'leisure':/상담|교육|강좌|수리|렌탈|서비스/.test(text)?'service':'goods');
 let intents=domain==='property'?['space']:['travel','tour'].includes(domain)?['refresh','experience']:domain==='leisure'?['experience','refresh']:domain==='home'?['discover','living']:domain==='service'?['discover','living']:['living'];
 if(/캠핑|운동|스포츠|등산/.test(text)&&!intents.includes('experience'))intents.push('experience');
 return {domain,intents};
}

let hubDomain='all',hubMode='all',hubSearch='';
const HUB_MODES=[['all','전체 상품'],['popular','최근 인기 목록'],['new','새로 등록']];
function hubPublic(){return data.products.filter(p=>p.status==='approved'&&!p.testImport);}
function hubRecent(value,days){const age=Date.now()-Date.parse(value);return Number.isFinite(age)&&age>=0&&age<days*86400000;}
function hubPool(mode=hubMode){
 const words=hubSearch.toLowerCase().split(/\s+/).filter(Boolean);
 return hubPublic().filter(p=>words.every(w=>[p.name,p.category,p.description,HUB_DOMAINS.find(([id])=>id===hubClassify(p).domain)?.[1]].join(' ').toLowerCase().includes(w)))
 .filter(p=>mode==='popular'?!!p.autoImport&&hubRecent(p.autoImport.checkedAt||p.autoImport.day,7):mode==='new'?hubRecent(p.created,14):true)
 .sort(hubOrder(mode));
}
// 배열 순서(다니엘 12/28): 최신순, 같은 날 등록된 상품끼리는 낮은 가격 먼저
function hubOrder(mode){const when=p=>String(mode==='popular'?p.autoImport?.checkedAt||'':p.created||'');const kst=v=>{const t=Date.parse(v);return Number.isFinite(t)?new Date(t+9*3600000).toISOString().slice(0,10):'';};const price=p=>Number(p.sellingPrice)>0?Number(p.sellingPrice):Infinity;
 return (a,b)=>kst(when(b)).localeCompare(kst(when(a)))||price(a)-price(b)||when(b).localeCompare(when(a));
}
function hubResults(){return hubPool().filter(p=>hubDomain==='all'||hubClassify(p).domain===hubDomain);}
function hubControls(){const pool=hubPool();return '<section class="panel hub-intro"><div class="eyebrow">FOSEJ SHOPPING</div><h2>인기 상품부터, 필요한 분야까지</h2><p>찾는 상품을 검색하고 분야를 선택하세요.</p><form id="hub-search" class="hub-search"><input aria-label="상품 검색" name="query" placeholder="상품명 · 지역 · 서비스 검색" value="'+esc(hubSearch)+'"><button class="button primary" type="submit">검색</button></form><div class="hub-chips" aria-label="상품 찾기 방식">'+HUB_MODES.map(([id,label])=>'<button class="button '+(hubMode===id?'primary':'')+'" data-hub-mode="'+id+'" aria-pressed="'+(hubMode===id)+'">'+label+' <span class="hub-count">'+hubPool(id).length+'</span></button>').join('')+'</div><h3>분야별로 찾기</h3><div class="hub-chips" aria-label="상품 분야">'+HUB_DOMAINS.map(([id,label])=>{const n=pool.filter(p=>id==='all'||hubClassify(p).domain===id).length;return '<button class="button '+(hubDomain===id?'primary':'')+'" data-hub-domain="'+id+'" aria-pressed="'+(hubDomain===id)+'">'+label+' <span class="hub-count">'+n+'</span></button>';}).join('')+'</div><p class="footnote">최근 인기 목록: 최근 7일 동안 판매처 공개 인기 목록에서 확인한 상품 · 새로 등록: 최근 14일. 실제 판매량 순위나 실시간 재고를 의미하지 않습니다. 개수는 검색 조건을 반영하며, 찾기 방식을 바꾸면 전체 분야로 이동합니다.</p><button class="button" data-hub-reset>전체 상품으로 초기화</button></section>';}
function hubDomainField(p){return '<div class="field"><label for="hubDomain">상품 분야</label><select id="hubDomain" name="hubDomain"><option value="">내용으로 자동 분류</option>'+HUB_DOMAINS.filter(([id])=>id!=='all').map(([id,label])=>'<option value="'+id+'" '+(p?.hubDomain===id?'selected':'')+'>'+label+'</option>').join('')+'</select><small>제품·여행·관광·레저·부동산·서비스의 실제 소개·예약 페이지를 등록하세요.</small></div>';}
function hubTags(p){const c=hubClassify(p);return '<div class="hub-tags"><span>'+esc(HUB_DOMAINS.find(([id])=>id===c.domain)?.[1]||'기타')+'</span>'+hubTopics(p).map(t=>'<span>'+esc(t)+'</span>').join('')+'</div>';}
function hubRewardNote(){if(typeof REWARDS_PAUSED!=='undefined'&&REWARDS_PAUSED)return '';const r=data.visitRewards;return '<div class="notice"><strong>외부 사이트 이동 리워드 · 100 FJ</strong><br>로그인 회원 · 동일 홍보 링크 하루 1회 · 하루 최대 10회(1,000 FJ), 한국시간 기준. 운영 준비금에서 지급하며 실제 사이트 열림·구매 여부는 확인하지 않습니다. 링크를 여러 번 등록해도 동일 주소는 중복 지급하지 않습니다.'+(r?'<br>오늘 지급 '+num(r.earned)+' FJ · '+r.count+'/10회':'<br>로그인 후 이동하면 지급 조건에 따라 적립됩니다.')+' <a href="#jf-wallet">내 적립 내역 →</a></div>';}

const HUB_TOPICS=[['의류·패션',/니트|팬츠|셔츠|폴라|플리스|자켓|재킷|패딩|의류|운동화|스니커즈/],['식품·음료',/김치|단백질|음료|커피|생수|쌀|한우|식품|과자|라면|닭가슴살/],['주방·가전',/블렌더|믹서|전자레인지|에어프라이어|텀블러|냄비|프라이팬|청소기|가전/],['생활용품',/키친타월|화장지|세제|물티슈|수건|생활용품/],['디지털',/노트북|모니터|이어폰|충전기|태블릿|스마트폰/],['뷰티',/화장품|크림|로션|샴푸|선크림|에센스/],['청소·관리',/청소|세차|홈클리닝/]];
function hubTopics(p){const t=[p.name,p.category].join(' ');return HUB_TOPICS.filter(([,re])=>re.test(t)).map(([label])=>label);}
function hubRelated(p){const domain=hubClassify(p).domain,topics=hubTopics(p),regions=['제주','서울','부산','강릉','여수','경주'];const text=[p.name,p.category].join(' '),region=regions.filter(r=>text.includes(r));const trip=['tour','travel','leisure'];
 return hubPublic().filter(q=>q.id!==p.id&&(!p.url||q.url!==p.url)).map(q=>{const d=hubClassify(q).domain,shared=hubTopics(q).filter(t=>topics.includes(t));let score=0,reason='';
 if(shared.length){score=40+shared.length;reason=shared.join(' · ');}
 if(trip.includes(domain)&&trip.includes(d)&&region.some(r=>[q.name,q.category].join(' ').includes(r))){score+=30;reason='같은 지역의 여행·체험';}
 if(domain===d&&!['goods','home'].includes(domain)){score+=10;reason=reason||'같은 분야';}
 const cat=String(p.category||'').trim();if(cat&&cat===q.category&&!/^(LIFESTYLE|제품|생활|홈쇼핑)$/i.test(cat)){score+=20;reason=reason||'같은 세부 카테고리';}
 return {product:q,score,reason};}).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||String(b.product.created||'').localeCompare(String(a.product.created||'')));
}
function hubRelatedPanel(p){const items=hubRelated(p),domain=hubClassify(p).domain,n=hubPublic().filter(q=>hubClassify(q).domain===domain).length;const cards=list=>productCards(list.map(r=>r.product));return '<section class="panel related-panel"><div class="heading"><div><h2>관련 상품 <span class="hub-count">'+items.length+'개</span></h2><p>품목·지역·분야가 연결되는 공개 상품입니다.</p></div><button class="button" data-hub-browse="'+esc(domain)+'">같은 분야 전체 '+n+'개 →</button></div>'+(items.length?cards(items.slice(0,4))+(items.length>4?'<details class="related-more"><summary>관련 상품 '+(items.length-4)+'개 더 보기</summary>'+cards(items.slice(4))+'</details>':''):'<p class="empty">현재 연결할 관련 상품이 없습니다. 같은 분야의 다른 상품을 둘러보세요.</p>')+'</section>';}
document.addEventListener('click',event=>{const b=event.target.closest('[data-hub-domain],[data-hub-mode],[data-hub-reset],[data-hub-browse]');if(!b)return;
 if(b.hasAttribute('data-hub-reset')){hubDomain='all';hubMode='all';hubSearch='';}
 if(b.dataset.hubDomain!==undefined)hubDomain=b.dataset.hubDomain;
 if(b.dataset.hubMode!==undefined){hubMode=b.dataset.hubMode;hubDomain='all';}
 if(b.dataset.hubBrowse!==undefined){hubMode='all';hubSearch='';hubDomain=b.dataset.hubBrowse;location.hash='#shop';}
 route();
});
document.addEventListener('submit',event=>{if(event.target.id!=='hub-search')return;event.preventDefault();hubSearch=String(new FormData(event.target).get('query')||'').trim();hubDomain='all';route();});
