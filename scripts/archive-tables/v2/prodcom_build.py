"""One figure per product, unit and period from the scanned issues (prodcom_monthly.py) and the typeset annual books
(prodcom_annual.py).

Monthly figures were published as provisional and revised in later issues. The figure published is the one of the most recent
issue in which it is confirmed:
  - the Dutch and the French issue, two separate scans, read the same; or
  - the year equals the sum of its twelve months on that line; or
  - another issue prints the same figure.
A later reading that is not confirmed counts as a misreading when it looks like one (a digit changed, lost or added); otherwise it
may be a revision, and the cell is left out. A differing figure of an earlier issue is kept as the provisional value.
Annual figures of the books are the document's own text and take precedence over scanned ones.
Units: the unit printed beside a quantity is small; where it is illegible the product's unit in all other issues and in the books
is used, when that is one and the same.
usage: python prodcom_build.py MONTHLY.jsonl.gz ANNUAL.json OUT.json
"""
import collections, gzip, json, re, sys

monthly, annual = sys.argv[1], json.load(open(sys.argv[2], encoding="utf-8"))
stat = collections.Counter()
issue_of = lambda pdf: re.search(r"_(\d{4}_\d{2})", pdf).group(1)
reads = []
for line in gzip.open(monthly, "rt", encoding="utf-8"):
    r = json.loads(line)
    if r["dash"]:
        stat["dash"] += 1; continue  # '-' is printed for nothing to report and for confidential figures alike
    reads.append(r)

# the unit of every product's quantity
units = collections.defaultdict(collections.Counter)
for d in annual:
    if d["table"] == "qty": units[d["code"]][d["unit"]] += 200
for r in reads:
    if r["table"] == "qty" and r["unit"] not in ("?", "qty?"): units[r["code"]][r["unit"]] += 1
main_unit = {c: u.most_common(1)[0][0] for c, u in units.items() if u.most_common(1)[0][1] >= .8 * sum(u.values())}
book_units = collections.defaultdict(set)
for d in annual:
    if d["table"] == "qty": book_units[d["code"]].add(d["unit"])

cells = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(list)))  # key -> issue -> value -> readings
desc = collections.defaultdict(collections.Counter)
for r in reads:
    u = r["unit"]
    if r["table"] == "qty":
        known = main_unit.get(r["code"])
        if u in ("?", "qty?"):
            if not known: stat["unit unknown"] += 1; continue
            u = known; stat["unit from the other issues"] += 1
        elif known and u != known and units[r["code"]][u] < .1 * sum(units[r["code"]].values()):
            u = known; stat["unit misread"] += 1
        if book_units[r["code"]]:  # 'kg P2O5' is read as 'kg'
            longer = [b for b in book_units[r["code"]] if b.startswith(u + " ")]
            if u not in book_units[r["code"]] and len(longer) == 1: u = longer[0]
    k = (r["table"], r["code"], u, r["period"])
    cells[k][issue_of(r["pdf"])][int(r["value"])].append(r)
    if r["desc"]: desc[(r["code"], r["lang"])][r["desc"]] += 1
codes_seen = collections.Counter(k[1] for k in cells for _ in cells[k])
book_codes = {d["code"] for d in annual}


def misread(a, b):
    """Could b be a misreading of a: a digit or two changed, or digits lost or added?"""
    a, b = str(a), str(b)
    if len(a) == len(b):
        return sum(x != y for x, y in zip(a, b)) <= (2 if len(a) >= 5 else 1)
    long_, short = (a, b) if len(a) > len(b) else (b, a)
    return long_.endswith(short) or long_.startswith(short) or len(long_) - len(short) >= 3 or \
        len(long_) - len(short) == 1 and any(long_[:i] + long_[i + 1:] == short for i in range(len(long_)))


out = {}
for k, by_issue in cells.items():
    if not 2 <= len(k[1]) <= 8 or len(k[1]) == 7 and k[1].isdigit():
        stat["not a product code"] += 1; continue
    issues = sorted(by_issue)
    printed = collections.defaultdict(set)
    for i in issues:
        for v in by_issue[i]: printed[v].add(i)
    chosen = why = None
    for pos in range(len(issues) - 1, -1, -1):
        i = issues[pos]; vals = by_issue[i]
        ok = {}
        for v, rs in vals.items():
            if len({r["lang"] for r in rs}) == 2: ok[v] = "two scans"
            if any(r["sum_ok"] for r in rs): ok[v] = "sum"
            if v not in ok and len(printed[v]) >= 2: ok[v] = "two issues"
        if len(ok) > 1:  # the sum allows for rounding: between figures a few units apart the one more scans show is right
            copies = {v: sum(len({r["pdf"] for r in by_issue[j].get(v, [])}) for j in issues) for v in ok}
            for v in sorted(ok, key=lambda v: copies[v]):
                if any(0 < abs(v - w) <= 7 and copies[w] > copies[v] for w in ok): del ok[v]; break
        if len(ok) > 1:  # both languages confirmed by something: the sum decides, then the number of issues
            best = [v for v in ok if ok[v] == "sum"] or sorted(ok, key=lambda v: -len(printed[v]))[:1]
            ok = {best[0]: ok[best[0]]} if len(best) == 1 else {}
        if ok:
            chosen, why = next(iter(ok.items()))
            later = [v for j in issues[pos + 1:] for v in by_issue[j] if v != chosen] + [v for v in vals if v != chosen]
            if any(not misread(chosen, v) for v in later):
                chosen = None; stat["later figure unconfirmed"] += 1
            break
    if chosen is None:
        stat["not confirmed"] += 1; continue
    if k[1] not in book_codes and codes_seen[k[1]] < 6:
        stat["code seen too rarely"] += 1; continue
    i = issues[pos]
    earlier = [v for j in issues[:pos] for v in by_issue[j] if v != chosen and len(printed[v]) + len(by_issue[j][v]) >= 3]
    n = len({r["pdf"] for j in issues for r in by_issue[j].get(chosen, [])})
    src = sorted({(r["pdf"], r["page"]) for r in by_issue[i][chosen]})
    out[k] = {"table": k[0], "code": k[1], "unit": k[2], "period": k[3], "value": chosen, "method": "checked" if why == "sum" else "consensus",
              "checks": [why], "pdfs_agree": n, "provisional_value": earlier[-1] if earlier else None, "sources": src, "issue": i}
    stat[why] += 1

# ---- figures standing under a misread product code: the same series again under an unrelated code, read in far fewer scans
related = lambda a, b: a.startswith(b) or b.startswith(a) or a.rstrip("0") == b.rstrip("0")
where = collections.defaultdict(list)
for k, d in out.items():
    if d["value"] >= 1000: where[(k[0], k[3], d["value"])].append(k)
for d in annual:
    if d["value"] >= 1000: where[(d["table"], d["period"], d["value"])].append((d["table"], d["code"], d["unit"], d["period"]))
twins = collections.defaultdict(set)
for ks in where.values():
    for a in ks:
        for b in ks:
            if a[1] != b[1] and not related(a[1], b[1]): twins[(a[0], a[1], b[1])].add(a[3])
strength = collections.Counter()
for k, d in out.items(): strength[(k[0], k[1], k[3])] = max(strength[(k[0], k[1], k[3])], d["pdfs_agree"])
drop = set()
for (tb, a, b), pers in twins.items():
    if len(pers) < 2:
        continue
    na = sum(strength[(tb, a, p)] for p in pers) / len(pers)
    nb = sum(50 if b in book_codes and a not in book_codes else strength[(tb, b, p)] for p in pers) / len(pers)
    if nb >= 2 * na:
        for k, d in out.items():
            if k[0] == tb and k[1] == a and (k[3] in pers or d["pdfs_agree"] <= 2 and any(k[3][:4] == p[:4] for p in pers)): drop.add(k)
for k in drop: del out[k]
stat["under a misread code"] = len(drop)
single = [k for k, d in out.items() if d["pdfs_agree"] < 2 and k[1] not in book_codes]
for k in single: del out[k]  # a code no book lists, in one scan only
stat["code and figure in one scan only"] = len(single)

# ---- a year that does not equal its months in its own issue: the months two scans or fewer support are not certain
year_read = collections.defaultdict(set)
for k, by_issue in cells.items():
    if len(k[3]) == 4:
        for i, vs in by_issue.items(): year_read[(*k, i)] |= set(vs)
months = lambda k: [(*k[:3], f"{k[3][:4]}-{m:02d}") for m in range(1, 13)]
for k in {(*k[:3], k[3][:4]) for k in out if "-" in k[3]}:
    ms = months(k)
    if not all(m in out for m in ms): continue
    ys = set().union(*(year_read.get((*k, out[m]["issue"]), set()) for m in ms)); s_ = sum(out[m]["value"] for m in ms)
    if ys and all(abs(s_ - y) > 7 for y in ys):
        for m in ms:
            if out[m]["pdfs_agree"] <= 2: del out[m]; stat["month doubtful: year differs"] += 1
        # nothing weak among the months: the year itself was misread
        if (*k,) in out and all(m in out for m in ms) and out[k]["pdfs_agree"] <= 2 and abs(s_ - out[k]["value"]) > 7 and misread(s_, out[k]["value"]):
            del out[k]; stat["year misread: differs from its months"] += 1

# ---- a figure far from all its neighbours that no sum confirms (leading digits lost in two scans)
series = collections.defaultdict(dict)
for k, d in out.items():
    if "-" in k[3]: series[k[:3]][k[3]] = d
for key, ds in series.items():
    per = sorted(ds)
    for i, p in enumerate(per):
        nb = sorted(ds[q]["value"] for q in per[max(0, i - 3):i] + per[i + 1:i + 4] if ds[q]["value"] > 0)
        v = ds[p]["value"]
        if len(nb) >= 4 and nb[len(nb) // 2] > 2000 and (v > 6 * nb[-1] or v < nb[0] / 6) and ds[p]["checks"] != ["sum"] and ds[p]["pdfs_agree"] <= 4:
            if out.pop((*key, p), None): stat["far from its neighbours"] += 1

for d in annual:
    k = (d["table"], d["code"], d["unit"], d["period"])
    old = out.get(k)
    if old:
        stat["annual figure of a scan also in the books"] += 1
        stat["  equal"] += old["value"] == d["value"]
        if old["value"] != d["value"] and d.get("provisional_value") is None and not misread(d["value"], old["value"]):
            d["provisional_value"] = old["value"]
    out[k] = {**d, "issue": "book"}

# a line "= 11+13 ..." or a tariff number is not a product: every code needs a description; the books' wording is exact
text = collections.defaultdict(dict)
for d in annual: text[d["code"]].update(d["desc"])
rows = []
for k, d in out.items():
    names = dict(text.get(k[1], {}))
    for lang in ("nl", "fr"):
        if lang not in names and desc[(k[1], lang)]: names[lang] = desc[(k[1], lang)].most_common(1)[0][0]
    if not names:
        stat["no description"] += 1; continue
    rows.append({**d, "desc": names})
json.dump(rows, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False)
print(len(cells), "cells ->", len(rows), dict(stat))
