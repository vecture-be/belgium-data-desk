"""Cross-PDF consensus over row readings (from rows.py).

Readings with the same (collection, row kind, label, number of values) are linked when at least half of
their positions (and >= 2) hold identical values; linked readings form one row cluster. Per position the
value is accepted when >= 2 distinct PDFs read it identically and agreeing PDFs >= 3x disagreeing PDFs.
usage: python consensus.py ROWS.jsonl.gz OUT.json
"""
import collections, gzip, json, sys


def main():
    R = [json.loads(l) for l in gzip.open(sys.argv[1], "rt", encoding="utf-8")]
    # Keep only rows with their block's usual column count: merged or split columns change the count.
    widths = collections.defaultdict(collections.Counter)
    for r in R:
        widths[(r["pdf"], r["page"], r["block"])][len(r["v"])] += 1
    R = [r for r in R if len(r["v"]) == widths[(r["pdf"], r["page"], r["block"])].most_common(1)[0][0]
         and widths[(r["pdf"], r["page"], r["block"])].most_common(1)[0][1] >= 2
         and all(len(x.replace(",", "").replace(".", "")) <= 13 for x in r["v"])]
    groups = collections.defaultdict(list)
    for i, r in enumerate(R):
        groups[(r["col"], r["kind"], r["label"], len(r["v"]))].append(i)
    clusters = []
    for key, idx in groups.items():
        parent = {i: i for i in idx}
        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]; x = parent[x]
            return x
        for a in range(len(idx)):
            for b in range(a + 1, len(idx)):
                va, vb = R[idx[a]]["v"], R[idx[b]]["v"]
                same = sum(x == y and x != "-" for x, y in zip(va, vb))
                if same >= max(2, -(-2 * len(va) // 3)):
                    parent[find(idx[a])] = find(idx[b])
        cl = collections.defaultdict(list)
        for i in idx: cl[find(i)].append(i)
        for members in cl.values():
            pdfs = {R[i]["pdf"] for i in members}
            if len(pdfs) < 2: continue
            n = key[3]
            vals, support, bests = [], [], []
            ed = {R[i]["pdf"]: R[i]["ed"] for i in members}
            for k in range(n):
                by = collections.defaultdict(set)
                for i in members: by[R[i]["v"][k]].add(R[i]["pdf"])
                best, bp = max(by.items(), key=lambda kv: len(kv[1]))
                other = len(pdfs) - len(bp)
                # release rule: >= 4 PDFs read it identically, from >= 2 editions, agreement >= 4x disagreement
                ok = len(bp) >= 4 and len({ed[p] for p in bp}) >= 2 and len(bp) >= 4 * other
                vals.append(best if ok else None); support.append([len(bp), other]); bests.append(best)
            titles = collections.Counter((R[i]["lang"], R[i]["title"]) for i in members)
            hdrs = collections.Counter((R[i]["lang"], R[i]["hdr"]) for i in members)
            clusters.append({"col": key[0], "kind": key[1], "label": key[2], "values": vals, "best": bests, "support": support,
                             "pdfs": sorted(pdfs), "langs": sorted({R[i]["lang"] for i in members}),
                             "editions": sorted({R[i]["ed"] for i in members}),
                             "title": {l: max(((t, c) for (lg, t), c in titles.items() if lg == l), key=lambda x: x[1])[0]
                                       for l in {lg for lg, _ in titles}},
                             "hdr": {l: max(((t, c) for (lg, t), c in hdrs.items() if lg == l), key=lambda x: x[1])[0]
                                     for l in {lg for lg, _ in hdrs}},
                             "where": [[R[i]["pdf"], R[i]["page"], R[i]["block"]] for i in members]})
    json.dump(clusters, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)
    acc = sum(v is not None for c in clusters for v in c["values"])
    tot = sum(len(c["values"]) for c in clusters)
    print(f"{len(R)} readings -> {len(clusters)} row clusters (>=2 PDFs), values accepted {acc}/{tot}")


if __name__ == "__main__":
    main()
