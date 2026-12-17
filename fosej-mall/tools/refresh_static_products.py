"""Replace the products in public/static-state.json with public best-seller lists.

usage: python3 tools/refresh_static_products.py public/static-state.json eleven.json auction.json ssg.json gmarket.json
Each list file: [{"url","name","image","rank","price"?}] collected from the seller's public best page.
Products without an image are dropped. Images are linked from the seller's CDN, not copied.
"""
import datetime, hashlib, json, sys
from urllib.parse import urlparse

SOURCES = {
    "eleven": ("11번가", "https://www.11st.co.kr/browsing/BestSeller.tmall?method=getBestSellerMain"),
    "auction": ("옥션", "https://corners.auction.co.kr/corner/categorybest.aspx"),
    "ssg": ("SSG.COM", "https://m.ssg.com/page/realtimebest.ssg"),
    "gmarket": ("G마켓", "https://www.gmarket.co.kr/n/best"),
    "coupang": ("쿠팡", "https://www.coupang.com/np/campaigns/82"),
    "musinsa": ("무신사", "https://www.musinsa.com/main/musinsa/ranking"),
    "oliveyoung": ("올리브영", "https://www.oliveyoung.co.kr/store/main/getBestList.do"),
    "ohouse": ("오늘의집", "https://store.ohou.se/ranks?type=best"),
    "kurly": ("컬리", "https://www.kurly.com/collections/market-best"),
    "yes24": ("YES24", "https://www.yes24.com/Product/Category/BestSeller?categoryNumber=001"),
    "gmcat": ("G마켓", "https://www.gmarket.co.kr/n/best"),
    "gsshop": ("GS SHOP", "https://www.gsshop.com/shop/tv/tvScheduleMain.gs"),
    "kmong": ("크몽", "https://kmong.com/"),
    "nolticket": ("NOL 티켓", "https://nol.yanolja.com/ticket"),
    "nolexhibit": ("NOL 티켓", "https://nol.yanolja.com/ticket"),
    "yeogi": ("여기어때", "https://www.yeogi.com/"),
    "spacecloud": ("스페이스클라우드", "https://www.spacecloud.kr/"),
}
# Specialty malls set the shop's 분야 directly; general malls are sorted by product keywords in hub.js.
DOMAIN = {"oliveyoung": "beauty", "musinsa": "fashion", "ohouse": "living", "kurly": "food", "yes24": "books",
          "gsshop": "home", "kmong": "service", "nolticket": "leisure", "nolexhibit": "leisure", "yeogi": "travel", "spacecloud": "property"}
# Channel-type sources (and per-item "domain" from a category best page) fix the 분야 regardless of product keywords.
FIXED = {"gsshop", "kmong", "nolticket", "nolexhibit", "yeogi", "spacecloud", "gmcat"}

state_file, *lists = sys.argv[1:]
state = json.load(open(state_file, encoding="utf-8"))
owner = next(m["id"] for m in state["members"] if m.get("role") == "owner")
now = datetime.datetime.now(datetime.timezone.utc)
checked = now.strftime("%Y-%m-%dT%H:%M:%S.000Z")
day = (now + datetime.timedelta(hours=9)).strftime("%Y-%m-%d")
per_source = []
for f in lists:
    src = f.rsplit("/", 1)[-1].split(".")[0]
    name, src_url = SOURCES[src]
    rows = []
    for i, p in enumerate(json.load(open(f, encoding="utf-8")), 1):
        if not p.get("image") or not p.get("name"):
            continue
        u = urlparse(p["url"])
        if u.scheme != "https" or urlparse(p["image"]).scheme != "https":
            continue
        rows.append({
            "id": hashlib.sha256(p["url"].encode()).hexdigest()[:32],
            "name": p["name"][:100],
            "category": name + " · 인기 목록",
            "hubDomain": p.get("domain") or DOMAIN.get(src, "goods"),
            **({"hubDomainFixed": True} if src in FIXED else {}),
            "description": f"{day} {name} 공개 인기 목록 {i}번째 상품입니다. 가격·옵션·배송비·재고는 판매처에서 확인해 주세요.",
            "url": p["url"],
            "images": [p["image"]],
            **({"sellingPrice": p["price"]} if isinstance(p.get("price"), int) and p["price"] > 0 else {}),
            "status": "approved", "ownerId": owner,
            "created": checked, "revision": 1, "reviewedAt": "", "reviewNote": "",
            "apiVerification": None,
            "autoImport": {"day": day, "source": src, "sourceUrl": src_url, "rank": i, "checkedAt": checked},
        })
    per_source.append(rows)
# interleave sources so the shop shows a mix
products, seen = [], set()
for i in range(max(map(len, per_source))):
    for rows in per_source:
        if i < len(rows) and rows[i]["url"] not in seen:
            seen.add(rows[i]["url"]); products.append(rows[i])
state["products"] = products
state["summary"]["productCount"] = len(products)
state["preview"]["productsRefreshedAt"] = day
json.dump(state, open(state_file, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("products", len(products), "without image", sum(1 for p in products if not p["images"]))
