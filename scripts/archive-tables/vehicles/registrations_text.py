"""New vehicles registered per municipality, 2005 and 2006: these two volumes of S740.A6 are digital, so the printed text is read as it is.

usage: python registrations_text.py PDF_DIR OUT.json
"""
import collections, glob, json, re, statistics, sys
import fitz


def table(path):
    """NIS code -> (eight figures, page) of the table of new vehicles; the volume also has one of all registrations"""
    out = collections.defaultdict(dict); titles = {}; kind = None
    for i, p in enumerate(fitz.open(path), 1):
        W = [w for w in p.get_text("words")]; codes = [w for w in W if re.fullmatch(r"\d{5}", w[4]) and w[0] < 200]
        if len(codes) < 10: continue
        if any(c[4] == "11001" for c in codes): kind = "second-hand" if kind else "new"; titles[kind] = (i, " ".join(b[4] for b in p.get_text("blocks") if re.search(r"(?i)per gemeente|par commune", b[4])).replace("\n", " "))
        left = max(w[2] for w in codes); rows = []
        for c in codes:
            y = (c[1] + c[3]) / 2; line = sorted(w for w in W if abs((w[1] + w[3]) / 2 - y) < 3.5 and w[0] > left)
            rows.append((c[4], [(w[2], int(w[4].replace(".", ""))) for w in line if re.fullmatch(r"\d{1,3}(\.\d{3})*|\d+", w[4])]))
        full = [r for _, r in rows if len(r) == 8]; edge = [statistics.median(r[k][0] for r in full) for k in range(8)]
        for code, r in rows:
            v = [0] * 8
            for x, n in r:
                k = min(range(8), key=lambda k: abs(edge[k] - x)); assert abs(edge[k] - x) < 6 and not v[k], (path, i, code, r); v[k] = n
            assert code not in out[kind], (path, i, code); out[kind][code] = (v, i)
    return out, titles


if __name__ == "__main__":
    res = {}
    for y in (2005, 2006):
        for l in "NF":
            f = glob.glob(f"{sys.argv[1]}/S740.A6{l}_*{y}.pdf")[0]; out, titles = table(f)
            for k, t in out.items():
                bad = [c for c, (v, _) in t.items() if sum(v[:7]) != v[7]]; print(y, l, titles[k], len(t), "rows, not adding up", len(bad), bad[:5], "sum", [sum(v[i] for v, _ in t.values()) for i in range(8)])
            res[f"{y}{l}"] = {"pdf": re.split(r"[\\/]", f)[-1], "tables": [{"title": k, "rows": t} for k, t in out.items()]}
    json.dump(res, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)
