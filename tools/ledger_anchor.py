"""Write the daily Supabase ledger anchor files (used by .github/workflows/ledger-anchor.yml).

usage: python3 tools/ledger_anchor.py proof.json ledger-anchors
Writes <dir>/<KST date>.json, <dir>/latest.json and appends to <dir>/log.csv.
"""
import csv, datetime, json, os, re, sys

src, out = sys.argv[1:3]
p = json.load(open(src, encoding="utf-8"))
if p.get("format") != "FOSEJ-SUPABASE-CHAIN-1":
    sys.exit("unexpected proof format: %r" % p.get("format"))
head = p.get("head") or {}
if not isinstance(head.get("seq"), int) or not re.fullmatch(r"[0-9a-f]{64}", str(head.get("hash", ""))):
    sys.exit("malformed proof head")
kst = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
day = kst.strftime("%Y-%m-%d")
anchor = {
    "format": p["format"], "algorithm": p.get("algorithm", "SHA-256"),
    "site": "https://suriking.kr", "anchoredAt": kst.isoformat(timespec="seconds"),
    "records": head["seq"], "head": {"seq": head["seq"], "hash": head["hash"]},
    "verified": bool(p.get("verified")), "problem": p.get("problem"), "proofGeneratedAt": p.get("generatedAt"),
}
os.makedirs(out, exist_ok=True)
for name in (day + ".json", "latest.json"):
    with open(os.path.join(out, name), "w", encoding="utf-8") as f:
        json.dump(anchor, f, ensure_ascii=False, indent=2); f.write("\n")
log = os.path.join(out, "log.csv")
new = not os.path.exists(log)
with open(log, "a", encoding="utf-8", newline="") as f:
    w = csv.writer(f)
    if new: w.writerow(["date_kst", "records", "head_hash", "verified", "problem"])
    w.writerow([day, head["seq"], head["hash"], "true" if anchor["verified"] else "false", p.get("problem") or ""])
gh = os.environ.get("GITHUB_OUTPUT")
if gh:
    with open(gh, "a", encoding="utf-8") as f:
        f.write(f"day={day}\nrecords={head['seq']}\nshort={head['hash'][:12]}\nverified={'true' if anchor['verified'] else 'false'}\n")
        f.write("problem=" + (p.get("problem") or "").replace("\n", " ") + "\n")
print(day, head["seq"], head["hash"][:12], "verified" if anchor["verified"] else "PROBLEM")
