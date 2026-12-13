"""Milk and cream collected by dairies (S510.A1, 'Ophalen van melk en room' / 'Opgehaalde hoeveelheden melk en room
+ invoer' / 'Ramassage du lait et de la crème'), 1974-2008 editions.

Schema from the page images:
  milk block, 8 columns (to the 1980s): ordinary, AA, A, total  x (quantity 1000 l, fat)
  milk block, 6 columns (1990s on):     ordinary, AA, total     x (quantity 1000 l, fat)
  cream block, 3 columns: cream quantity (1000 kg; 1000 l in later editions, read from the header), cream fat %,
                          skimmed milk 1000 l
Fat for milk is printed under 'g/l' but early editions print percentages (3.47): the unit is decided by magnitude
(< 10: %, else g/l) and stated per value.
usage: python milk.py WORDS_GLOB OUT.jsonl.gz
"""
import glob, gzip, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import pages2

HEAD = re.compile(r"ophalen van melk|opgehaalde hoeveelheden melk|ramassage du lait|collecte de lait|quantit.s collect.es de lait", re.I)
MILK8 = ["ordinary", "AA", "A", "total"]
MILK6 = ["ordinary", "AA", "total"]


def readings(doc):
    ed = int(re.search(r"(19|20)\d\d", doc["pdf"]).group())
    for p in doc["pages"]:
        if not p["words"]:
            continue
        try:
            heading, blocks = pages2.page_blocks(p)
        except Exception:
            continue
        table_ev = "title" if HEAD.search(" ".join(heading[:6])) else "content"  # content: kept only if its rows link (resolve.py)
        for bi, b in enumerate(blocks):
            n = len(b["colx"])
            hdr = " ".join(w[0] for ln in b["hdr"] for w in ln).lower()
            cream_blk = bool(re.search(r"mager|[ée]cr[ée]m", hdr)) or n == 3
            if n in (6, 8) and not cream_blk:
                classes = MILK8 if n == 8 else MILK6
                cols = [(c, m) for c in classes for m in ("milk_1000l", "milk_fat")]
            elif n == 3:
                own = (b["cols"][0] if b.get("cols") else "").lower()  # header words above the cream quantity column
                cream_unit = "1000kg" if re.search(r"\bkg\b", own) else ("1000l" if re.search(r"1\s*000\s*[l1i]\b", own) else None)
                if cream_unit is None:  # header unreadable: unit by edition, from the page images (kg to 1997, litres from 1999)
                    cream_unit = "1000kg" if ed <= 1997 else ("1000l" if ed >= 1999 else None)
                if cream_unit is None:
                    continue
                cols = [("cream", "cream_" + cream_unit), ("cream", "cream_fat_pct"), ("skimmed", "milk_1000l")]
            else:
                continue
            yrows = [int(r["label"]) for r in b["rows"] if r["kind"] == "year"]
            for r in b["rows"]:
                if r["kind"] not in ("year", "month"):
                    continue
                y = int(r["label"][:4])
                if y > ed or (r["kind"] == "year" and len(yrows) > 1 and y - 1 not in yrows and y + 1 not in yrows):
                    continue
                if r["kind"] == "month" and not ed - 2 <= y <= ed:
                    continue
                for j, v in enumerate(r["v"]):
                    if v is None:
                        continue
                    cls, me = cols[j]
                    if me == "milk_fat":
                        try:
                            me = "milk_fat_pct" if float(v) < 10 else "milk_fat_gl"
                        except ValueError:
                            continue
                    yield {"table": "milk_collection", "class": cls, "measure": me, "period": r["label"], "area": "01000",
                           "value": v, "pdf": doc["pdf"], "lang": doc["lang"], "ed": ed, "page": p["page"],
                           "rid": f'{doc["pdf"]}|{p["page"]}|{bi}|{r.get("i")}', "ev": r.get("ev") or "explicit",
                           "dims": [cls, me], "table_ev": table_ev}


if __name__ == "__main__":
    n = 0
    with gzip.open(sys.argv[2], "wt", encoding="utf-8") as f:
        for fn in sorted(glob.glob(sys.argv[1])):
            for r in readings(json.load(gzip.open(fn, "rt", encoding="utf-8"))):
                f.write(json.dumps(r) + "\n"); n += 1
    print(n, "cell readings")
