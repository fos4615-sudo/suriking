"""Write supabase/products.sql from public/static-state.json so product reviews can be checked and rewarded in Supabase.

usage: python3 -I tools/build-supabase-products.py public/static-state.json supabase/products.sql
Run the output in the Supabase SQL Editor after every product refresh. Products no longer listed are deactivated, not deleted.
"""
import json, sys
src, out = sys.argv[1:3]
st = json.load(open(src, encoding="utf-8"))
q = lambda s: "'" + str(s).replace("'", "''") + "'"
rows = [f"({q(p['id'])},{q(p['name'][:200])},{q(p['url'])})" for p in st["products"] if p.get("status") == "approved"]
sql = ["-- FOSEJ Mall 상품 목록 → Supabase (상품평 확인용). 자동 생성 파일, 직접 고치지 마세요.",
       "begin;",
       "update public.products set active = false;",
       "insert into public.products(id,name,url) values\n" + ",\n".join(rows) +
       "\non conflict (id) do update set name = excluded.name, url = excluded.url, active = true;",
       "commit;", ""]
open(out, "w", encoding="utf-8").write("\n".join(sql))
print("products", len(rows))
