"""Consensus + verification for PRODCOM / CPA cells (prodcom.py output).

key = (table, code, unit, period). period 'YYYY:Y' = annual column; 'YYYY:n' = sub-period column n.
Sub-period columns are only published with a proven meaning:
  - n > 4 anywhere in that year's layout -> months;
  - annual value = sum of the 4 (or 12) sub-period values (exact within rounding) -> quarters (or months), checked.
Annual values: published by consensus (>= 4 PDFs, >= 2 editions, agreement >= 4x), or checked by the sub-period sum.
Withheld: unit unknown, contested (2nd value with >= 2 PDFs not earlier-only), a value table child larger than
its parent code in the same period, periods implausibly old for the edition.
usage: python prodcom_build.py CELLS.jsonl.gz OUT.json
"""
import collections, gzip, json, re, sys
from source_adjudications import prodcom_readings

cells = collections.defaultdict(lambda: collections.defaultdict(set))
eds, src, desc = collections.defaultdict(dict), collections.defaultdict(set), collections.defaultdict(collections.Counter)
for r in prodcom_readings(json.loads(line) for line in gzip.open(sys.argv[1], "rt", encoding="utf-8")):
    year = int(r["period"][:4])
    if r["ed"] - year > 16 or year > r["ed"] or r["unit"] == "?":
        continue
    if not r["period"].endswith(":Y"):
        # sub-period columns are months (monthly statistics; MM/YYYY notation; 99.6% of columns precede their issue).
        # A month after the issue's own month is a misread header: dropped. Months older than 2 years: dropped.
        im = re.search(r"_(\d{4})_(\d{2})", r["pdf"])
        mo = int(r["period"][5:])
        if not im or (year, mo) > (int(im.group(1)), int(im.group(2))) or int(im.group(1)) - year > 2:
            continue
    if r.get("label_evidence") not in {"explicit_code_header", "paired_explicit_headers"}:
        continue  # older OCR dumps have no independently established row-label evidence
    k = (r["table"], r["code"], r["unit"], r["period"])
    v = "0" if r["value"] == "-" else r["value"]
    cells[k][v].add(r["pdf"]); eds[k][r["pdf"]] = r["ed"]; src[k].add((r["pdf"], r["page"], v, r.get("code_page", r["page"])))
    if r["desc"]: desc[(r["table"], r["code"], r["lang"])][r["desc"]] += 1

# PRODCOM figures are provisional and revised in later issues: the value published is the one printed in the most
# recent issue, accepted when that issue's Dutch and French versions (two independent scans of the same printing)
# read it identically, or when at least two issues agree on it. Earlier different figures are kept as provisional.
ISSUE = re.compile(r"_(\d{4})_(\d{2})")
best, support, provisional, contested, basis = {}, {}, {}, set(), {}
for k, by in cells.items():
    per_issue = collections.defaultdict(lambda: collections.defaultdict(set))  # issue -> {lang: set(values)}
    for v, pdfs in by.items():
        for p in pdfs:
            m = ISSUE.search(p); iss = m.group(0) if m else p
            per_issue[iss]["F" if "F_" in p.split("/")[-1][:9] else "N"].add(v)
    # A single scan with contradictory readings is not a vote. Do not select
    # a value from a conflicting language/issue based on input iteration order.
    issue_votes = {iss: {lang: next(iter(vs)) for lang, vs in langs.items() if len(vs) == 1}
                   for iss, langs in per_issue.items()}
    issues = sorted(issue_votes)
    latest = issue_votes[issues[-1]]
    chosen = None
    if len(set(latest.values())) == 1 and len(latest) == 2:
        chosen, why = next(iter(latest.values())), "nl_fr_same_issue"
    else:
        agree = collections.Counter(v for d in issue_votes.values() for v in set(d.values()))
        top = [v for v, n in agree.items() if n >= 2]
        if len(top) == 1 and top[0] in latest.values():
            chosen, why = top[0], "two_issues_agree"
    if chosen is None:
        contested.add(k); best[k] = max(by, key=lambda v: len(by[v])); support[k] = (len(by[best[k]]), 0, 1); continue
    best[k] = chosen; basis[k] = why
    older = [v for iss in issues[:-1] for v in issue_votes[iss].values() if v != chosen]
    if older: provisional[k] = collections.Counter(older).most_common(1)[0][0]
    support[k] = (len(by[chosen]), sum(len(p) for v, p in by.items() if v != chosen), len(issues))

num = float
verified, label = collections.defaultdict(set), {}
by_year = collections.defaultdict(dict)
for (tb, code, unit, per), v in best.items():
    by_year[(tb, code, unit, per[:4])][per[5:]] = v
for (tb, code, unit, y), d in by_year.items():
    for s_ in d:
        if s_ != "Y":
            label[(tb, code, unit, f"{y}:{s_}")] = f"{y}-{int(s_):02d}"
    if "Y" in d:
        label[(tb, code, unit, f"{y}:Y")] = y
        months = [str(i) for i in range(1, 13)]
        a = num(d["Y"])
        if all(m in d for m in months) and a and abs(sum(num(d[m]) for m in months) - a) <= 0.5 * 12:
            for m in months: verified[(tb, code, unit, f"{y}:{m}")].add("months")
            verified[(tb, code, unit, f"{y}:Y")].add("months")


def child_too_big(k):
    tb, code, unit, per = k
    if tb != "value": return False
    for i in range(len(code) - 1, 1, -1):
        pk = (tb, code[:i], unit, per)
        if pk in best and pk not in contested and num(best[k]) > num(best[pk]):
            return True
    return False


out, stat = [], collections.Counter()
for k, v in best.items():
    n, other, ne = support[k]
    if k not in label: stat["sub_period_meaning_unproven"] += 1; continue
    if k in contested: stat["contested"] += 1; continue
    if child_too_big(k): stat["child_larger_than_parent"] += 1; continue
    m = "checked" if verified[k] else "consensus"
    if not m: stat["withheld"] += 1; continue
    stat[m] += 1
    tb, code, unit, per = k
    dl = {lang: desc[(tb, code, lang)].most_common(1)[0][0] for lang in ("nl", "fr") if desc[(tb, code, lang)]}
    out.append({"table": tb, "code": code, "unit": unit, "period": label[k], "value": num(v), "method": m,
                "checks": sorted(verified[k]), "pdfs_agree": n, "pdfs_disagree": other, "desc": dl,
                "provisional_value": None if provisional.get(k) is None else num(provisional[k]),
                "label_sources": sorted({(p_, g_, cp_) for p_, g_, vv_, cp_ in src[k] if vv_ == best[k]}), "sources": sorted({(p_, g_) for p_, g_, vv_, cp_ in src[k] if vv_ == best[k]}, key=lambda t: re.sub(r"[^0-9_]", "", t[0])[-7:], reverse=True)[:4]})
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)
print(len(best), "cells;", dict(stat))
