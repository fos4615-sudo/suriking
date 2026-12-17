"""Apply collected reference prices to public/static-state.json.

usage: python3 -I tools/apply_prices.py public/static-state.json prices.json
prices.json: {"<product url>": {"price": 12345 | null, "label": "옵션별 요금" | null, "soldOut": bool}}
A numeric price sets sellingPrice (shown as "등록 당시 참고 가격"); a label without price shows the label instead.
"""
import datetime, json, sys
state_path, prices_path = sys.argv[1:3]
st = json.load(open(state_path, encoding="utf-8"))
prices = json.load(open(prices_path, encoding="utf-8"))
now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
n_price = n_label = n_sold = 0
for p in st["products"]:
    v = prices.get(p["url"])
    if not v:
        continue
    price, label = v.get("price"), v.get("label") or ("일시품절" if v.get("soldOut") else None)
    if isinstance(price, int) and 0 < price < 100_000_000:
        p["sellingPrice"] = price; p["priceLabel"] = label or None; p["priceRecordedAt"] = now; n_price += 1
    elif label:
        p["sellingPrice"] = None; p["priceLabel"] = label; p["priceRecordedAt"] = now; n_label += 1
    if v.get("soldOut"):
        p["soldOut"] = True; n_sold += 1
    else:
        p.pop("soldOut", None)
json.dump(st, open(state_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("price", n_price, "label", n_label, "soldOut", n_sold, "of", len(st["products"]))
