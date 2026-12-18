"""suriking.kr 정적 안내 페이지(/about/, /privacy/, /terms/) 생성기.
검색엔진·애드센스 심사 봇이 자바스크립트 없이도 읽을 수 있도록, legal.js가 화면에 그리는 내용을 HTML 파일로 굳혀 둡니다.
사용: python3 build_static_pages.py <legal.json 경로>  (legal.json = 화면에서 뽑은 {"privacy": html, "terms": html})
legal.js를 고치면 이 스크립트를 다시 실행해 주세요."""
import json,sys,os,re,html
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
V=re.search(r'community\.css\?v=([0-9a-z]+)',open(os.path.join(ROOT,'index.html'),encoding='utf-8').read()).group(1)
HEAD='''<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7440251533050416" crossorigin="anonymous"></script>
<meta name="google-adsense-account" content="ca-pub-7440251533050416">
<title>{title} · 포스이제이몰 FOSEJ Mall</title><meta name="description" content="{desc}"><link rel="canonical" href="https://suriking.kr/{slug}/">
<link rel="stylesheet" href="/fosej-mall/public/community.css?v={v}"><style>body{{display:block}}.static-wrap{{max-width:920px;margin:0 auto;padding:24px 18px 60px}}.static-nav{{display:flex;gap:14px;flex-wrap:wrap;margin:0 0 18px}}.static-nav a{{text-decoration:underline}}</style></head>
<body><div class="static-wrap"><nav class="static-nav" aria-label="사이트 안내"><a href="/">← 포스이제이몰 홈</a><a href="/about/">서비스 소개·문의</a><a href="/terms/">이용약관</a><a href="/privacy/">개인정보처리방침</a></nav><main id="content">'''
FOOT='''</main><footer>Ƒ 포스이제이몰 FOSEJ Mall · 운영자 정충길 · 문의 fos4615@gmail.com · <a href="/about/">서비스 소개</a> · <a href="/terms/">이용약관</a> · <a href="/privacy/">개인정보처리방침</a></footer></div></body></html>
'''
ABOUT='''<header class="page-heading"><div class="eyebrow">ABOUT</div><h1>포스이제이몰 소개</h1><p>여러 판매처의 인기 상품을 한곳에서 찾아보고, 마음에 드는 상품은 원래 판매처에서 구매하도록 안내하는 홍보 쇼핑몰입니다. 영문 이름 FOSEJ는 <strong>‘포스이제이’</strong>라고 읽습니다.</p></header>
<div class="notice"><strong>테스트 운영 중</strong><br>정식 서비스 전의 테스트 버전입니다. 기능과 화면을 계속 고치고 있으며, FJ 보상 여부와 기준은 회원 전체 협의를 거쳐 정식 오픈 후 적용합니다.</div>
<section class="panel"><h2>무엇을 하는 곳인가요</h2><ul>
<li><strong>상품 찾기:</strong> G마켓·옥션·SSG·쿠팡 등 국내 판매처의 상품을 카테고리별로 모아 보여 줍니다. 상품을 누르면 원래 판매처 페이지가 새 창으로 열립니다.</li>
<li><strong>판매하지 않습니다:</strong> FOSEJ Mall은 상품을 직접 팔거나 결제를 받지 않습니다. 가격·재고·배송·교환은 각 판매처의 안내를 따르며, 화면의 가격은 기록한 시점의 참고 가격입니다.</li>
<li><strong>정보공유 게시판:</strong> 회원이 운영 공지와 자료를 나누는 공개 게시판입니다.</li>
<li><strong>운영 기록 공개:</strong> 광고 수입, 운영비, 회원 FJ 장부를 공개하고, 장부는 SHA-256 해시로 이어 기록해 누구나 변경 여부를 확인할 수 있게 했습니다.</li>
<li><strong>광고:</strong> 운영비는 Google AdSense 광고 수입으로 마련합니다. 광고 클릭을 요청하거나 클릭에 보상을 주지 않습니다.</li></ul></section>
<section class="panel"><h2>운영자와 문의</h2><p>운영자: 정충길 (FOSEJ몰 운영자 · 개인정보 보호책임자)<br>이메일: <a href="mailto:fos4615@gmail.com">fos4615@gmail.com</a><br>상품·가격·배송 문의는 해당 판매처로, 사이트 이용·개인정보 문의는 위 이메일로 보내 주세요.</p></section>'''
def page(slug,title,desc,body):
    d=os.path.join(ROOT,slug);os.makedirs(d,exist_ok=True)
    open(os.path.join(d,'index.html'),'w',encoding='utf-8').write(HEAD.format(title=title,desc=html.escape(desc),slug=slug,v=V)+body+FOOT)
legal=json.load(open(sys.argv[1],encoding='utf-8'))
clean=lambda h:re.sub(r'href="#(privacy|terms)"',lambda m:'href="/'+m.group(1)+'/"',h)
page('about','서비스 소개·문의','포스이제이몰(FOSEJ Mall)은 여러 판매처의 인기 상품을 모아 원래 판매처로 안내하는 홍보 쇼핑몰입니다. 운영자와 문의 방법을 안내합니다.',ABOUT)
page('privacy','개인정보처리방침','FOSEJ Mall 개인정보처리방침 · 수집 항목, 보관 기간, 처리 위탁, 쿠키와 광고, 보호책임자 안내',clean(legal['privacy']))
page('terms','이용약관','FOSEJ Mall 이용약관 · 회원가입, FJ, 상품평과 게시글, 금지 행위, 책임과 분쟁',clean(legal['terms']))
print('ok',V)
