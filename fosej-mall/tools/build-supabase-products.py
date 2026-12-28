"""Write supabase/products.sql from public/static-state.json so product reviews can be checked and rewarded, and AI orders can be checked against the catalog price, in Supabase.

usage: python3 -I tools/build-supabase-products.py public/static-state.json supabase/products.sql
Run the output in the Supabase SQL Editor after every product refresh. Products no longer listed are deactivated, not deleted.
"""
import json, sys
src, out = sys.argv[1:3]
st = json.load(open(src, encoding="utf-8"))
q = lambda s: "'" + str(s).replace("'", "''") + "'"
price = lambda p: str(p["sellingPrice"]) if isinstance(p.get("sellingPrice"), int) and 0 < p["sellingPrice"] <= 100000000 else "null"
rows = [f"({q(p['id'])},{q(p['name'][:200])},{q(p['url'])},{price(p)})" for p in st["products"] if p.get("status") == "approved"]
sql = ["-- FOSEJ Mall 상품 목록 → Supabase (상품평 확인용). 자동 생성 파일, 직접 고치지 마세요.",
       "begin;",
       "update public.products set active = false;",
       "alter table public.products add column if not exists price_krw integer;",
       "insert into public.products(id,name,url,price_krw) values\n" + ",\n".join(rows) +
       "\non conflict (id) do update set name = excluded.name, url = excluded.url, price_krw = excluded.price_krw, active = true;",
       "commit;", ""]
open(out, "w", encoding="utf-8").write("\n".join(sql))
print("products", len(rows))
