"""Property sales by arrondissement, province and region (Statbel S440.A1, part A).

Two phases, so that OCR (slow, needs tesseract) runs once and parsing can be
developed and rerun anywhere:

  ocr     Locate the part-A table pages ("TABEL 1..4" / "TABLEAU 1..4") and store
          every OCR word with its coordinates, gzipped JSON per shard.
            python scripts/pdf-family-regional.py ocr AUDIT.json --out DIR --shard I --shards N [--only NAME ...]
  parse   Rebuild the tables from stored words, check them and build the release
          candidates (see parse_* below).
            python scripts/pdf-family-regional.py parse DIR/words-*.json.gz --out DIR

Network: the reviewed Statbel host only, via pdf-archive-batch.fetch. Nothing is
published by this script.
"""
import argparse
import glob
import gzip
import hashlib
import importlib.util
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


COLLECTION = "/publications/S440.A1/"
TABLE_TITLE = re.compile(r"\bTAB(?:EL|LEAU)\s*[1-4IV]{1,2}\b", re.I)
PART_A_PAGES = range(8, 60)


def edition_of(url):
    years = [int(y) for y in re.findall(r"(19\d\d|20\d\d)", url.rsplit("/", 1)[-1])]
    return max(years) if years else None


def lang_of(url):
    return "fr" if "/S440.A1F_" in url else "nl"


def quick_text(page):
    if len(page.chars) >= 30:
        return page.extract_text() or "", "digital"
    with tempfile.TemporaryDirectory() as tmp:
        img = Path(tmp) / "p.png"
        page.to_image(resolution=150).original.save(img)
        out = subprocess.run(["tesseract", str(img), "stdout", "-l", "nld+fra", "--psm", "6"],
                             capture_output=True, timeout=60, text=True, encoding="utf-8")
    return out.stdout, "ocr"


def page_words(page, mode, ocr):
    if mode == "digital":
        ws = page.extract_words(keep_blank_chars=False, use_text_flow=False)
        return [[w["text"], round(w["x0"], 1), round(w["top"], 1), round(w["x1"], 1), round(w["bottom"], 1), 100]
                for w in ws]
    return [[w["text"], round(w["x0"], 1), round(w["top"], 1), round(w["x1"], 1), round(w["bottom"], 1),
             round(w["confidence"])] for w in ocr.ocr_words(page)]


def ocr_phase(audit_path, out, shard, shards, minutes, only):
    import pdfplumber
    ocr = load("pdf_ocr", "pdf-ocr-tables.py")
    batch = load("pdf_batch", "pdf-archive-batch.py")
    audit = json.loads(Path(audit_path).read_text(encoding="utf-8"))
    family = sorted((c for c in audit["candidates"] if COLLECTION in c["url"] and batch.eligible(c)),
                    key=lambda c: c["url"])
    if only:
        family = [c for c in family if c["url"].rsplit("/", 1)[-1] in only]
    mine = [c for i, c in enumerate(family) if i % shards == shard]
    cache = out / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + minutes * 60
    docs = []
    for c in mine:
        url = c["url"]
        doc = {"url": url, "edition": edition_of(url), "lang": lang_of(url), "state": "pending", "pages": [],
               "catalogue_id": (c.get("references") or [{}])[0].get("datasetId")}
        docs.append(doc)
        if time.monotonic() > deadline:
            doc["state"] = "skipped_deadline"
            continue
        target = cache / (hashlib.sha256(url.encode()).hexdigest() + ".pdf")
        try:
            if not target.exists():
                batch.fetch(url, target)
            doc["sha256"] = hashlib.sha256(target.read_bytes()).hexdigest()
            with pdfplumber.open(target) as pdf:
                doc["page_count"] = len(pdf.pages)
                for n in PART_A_PAGES:
                    if n > len(pdf.pages) or time.monotonic() > deadline:
                        break
                    page = pdf.pages[n - 1]
                    try:
                        text, mode = quick_text(page)
                        if not TABLE_TITLE.search(text):
                            continue
                        doc["pages"].append({"page": n, "mode": mode, "width": page.width, "height": page.height,
                                             "words": page_words(page, mode, ocr)})
                    except Exception as e:  # one bad page must not lose the document
                        doc.setdefault("page_errors", []).append(f"p{n}: {str(e)[:120]}")
                    finally:
                        page.close()
            doc["state"] = "done" if time.monotonic() <= deadline else "partial_deadline"
        except Exception as e:
            doc["state"] = "error"
            doc["error"] = str(e)[:300]
    with gzip.open(out / f"words-{shard}.json.gz", "wt", encoding="utf-8") as f:
        json.dump({"documents": docs}, f)
    print(f"shard {shard}: {len(mine)} PDFs, {sum(len(d['pages']) for d in docs)} table pages, "
          f"states {[d['state'] for d in docs]}")


# --------------------------------------------------------------------------- parse
# Administrative units (NIS codes). Names NL / FR as printed in the editions.
ARRONDISSEMENTS = {
    11: ("Antwerpen", "Anvers"), 12: ("Mechelen", "Malines"), 13: ("Turnhout", "Turnhout"),
    21: ("Brussel-Hoofdstad", "Bruxelles-Capitale"), 23: ("Halle-Vilvoorde", "Hal-Vilvorde"),
    24: ("Leuven", "Louvain"), 25: ("Nijvel", "Nivelles"),
    31: ("Brugge", "Bruges"), 32: ("Diksmuide", "Dixmude"), 33: ("Ieper", "Ypres"), 34: ("Kortrijk", "Courtrai"),
    35: ("Oostende", "Ostende"), 36: ("Roeselare", "Roulers"), 37: ("Tielt", "Tielt"), 38: ("Veurne", "Furnes"),
    41: ("Aalst", "Alost"), 42: ("Dendermonde", "Termonde"), 43: ("Eeklo", "Eeklo"), 44: ("Gent", "Gand"),
    45: ("Oudenaarde", "Audenarde"), 46: ("Sint-Niklaas", "Saint-Nicolas"),
    51: ("Aat", "Ath"), 52: ("Charleroi", "Charleroi"), 53: ("Bergen", "Mons"), 54: ("Moeskroen", "Mouscron"),
    55: ("Zinnik", "Soignies"), 56: ("Thuin", "Thuin"), 57: ("Doornik", "Tournai"),
    61: ("Hoei", "Huy"), 62: ("Luik", "Liège"), 63: ("Verviers", "Verviers"), 64: ("Borgworm", "Waremme"),
    71: ("Hasselt", "Hasselt"), 72: ("Maaseik", "Maaseik"), 73: ("Tongeren", "Tongres"),
    81: ("Aarlen", "Arlon"), 82: ("Bastenaken", "Bastogne"), 83: ("Marche-en-Famenne", "Marche-en-Famenne"),
    84: ("Neufchâteau", "Neufchâteau"), 85: ("Virton", "Virton"),
    91: ("Dinant", "Dinant"), 92: ("Namen", "Namur"), 93: ("Philippeville", "Philippeville"),
}
PROVINCES = {
    10: ("Antwerpen", "Anvers"), 20: ("Brabant", "Brabant"), 201: ("Vlaams-Brabant", "Brabant flamand"),
    202: ("Waals-Brabant", "Brabant wallon"), 30: ("West-Vlaanderen", "Flandre occidentale"),
    40: ("Oost-Vlaanderen", "Flandre orientale"), 50: ("Henegouwen", "Hainaut"), 60: ("Luik", "Liège"),
    70: ("Limburg", "Limbourg"), 80: ("Luxemburg", "Luxembourg"), 90: ("Namen", "Namur"),
}
REGIONS = {"brussels": ("Brussels Hoofdstedelijk Gewest", "Brussels Gewest", "Région de Bruxelles-Capitale",
                        "Région bruxelloise"),
           "flanders": ("Vlaams Gewest", "Région flamande"), "wallonia": ("Waals Gewest", "Région wallonne")}


def norm(s):
    import unicodedata
    s = unicodedata.normalize("NFKD", s.lower())
    return re.sub(r"[^a-z]", "", "".join(c for c in s if not unicodedata.combining(c)))


def province_of(arr, year):
    if arr == 21:
        return None if year >= 1995 else 20
    if arr in (23, 24):
        return 201 if year >= 1995 else 20
    if arr == 25:
        return 202 if year >= 1995 else 20
    return arr // 10 * 10


def region_of_province(p):
    return {10: "flanders", 201: "flanders", 30: "flanders", 40: "flanders", 70: "flanders",
            202: "wallonia", 50: "wallonia", 60: "wallonia", 80: "wallonia", 90: "wallonia"}.get(p)


def classify_label(label):
    """Return ('belgium'|'region'|'province'|'arrondissement', key) or None."""
    import difflib
    n = norm(label)
    if not n:
        return None
    if n.startswith(("belgie", "belgique", "royaume", "hetrijk", "rijk")) or n in ("totaal", "total"):
        return ("belgium", "BE")
    n = re.sub(r"(waarvan|dont)$", "", n)
    if "gewest" in n or n.startswith("region"):
        score, key = max((difflib.SequenceMatcher(None, n, norm(x)).ratio(), k)
                         for k, names in REGIONS.items() for x in names)
        return ("region", key) if score > .8 else None
    kind, table = None, None
    if n.startswith(("arrondissement", "arr")):
        kind, table = "arrondissement", ARRONDISSEMENTS
        n = re.sub(r"^arr(ondissement)?(de|d)?", "", n)
    elif n.startswith(("provincie", "province", "prov")):
        kind, table = "province", PROVINCES
        n = re.sub(r"^prov(incie|ince)?(de|du|d|van)?", "", n)
    else:
        return None
    best, score = None, 0
    for code, names in table.items():
        for name in names:
            r = difflib.SequenceMatcher(None, n, norm(name)).ratio()
            if r > score:
                best, score = code, r
    return (kind, best) if score >= .8 else None


# Group headings are printed in mixed case; page titles are upper case and also
# contain words such as APPARTEMENTEN, so matching is case-sensitive.
TARGETS = {  # villas in the release = herenhuizen + villa's
    "houses": re.compile(r"^Woonhuizen$"),
    "herenhuizen": re.compile(r"^Herenhuizen$"),
    "villas": re.compile(r"^Villa'?s$"),
    "apartments": re.compile(r"^Appartementen$"),
    "building_land": re.compile(r"^Bouwgronden$"),
}
NUMERIC = re.compile(r"^\d+$")
DASH = re.compile(r"^[-–—_~=]+$")


def lines_of(words):
    if not words:
        return [], 1
    hs = sorted(w[4] - w[2] for w in words)
    h = max(hs[len(hs) // 2], 1)
    rows = []
    for w in sorted(words, key=lambda w: ((w[2] + w[4]) / 2, w[1])):
        y = (w[2] + w[4]) / 2
        if rows and abs(y - rows[-1][0]) <= h * .5:
            rows[-1][1].append(w)
            rows[-1][0] = (rows[-1][0] * (len(rows[-1][1]) - 1) + y) / len(rows[-1][1])
        else:
            rows.append([y, [w]])
    return [(y, sorted(ws, key=lambda w: w[1])) for y, ws in rows], h


VALUE = re.compile(r"^(\d+|\d{1,3}(?:\.\d{3})+)$")


def is_value(text):
    return bool(VALUE.match(text) or DASH.match(text))


def joined_tokens(ws, dw):
    """Value tokens of one line, thousands groups rejoined. Measured on the scans in
    digit widths: gaps inside a number 0.6-1.5, before a 3-digit column value >= 4.3."""
    out = []
    for w in ws:
        if not is_value(w[0]):
            continue
        prev = out[-1] if out else None
        if (prev and VALUE.match(prev[0]) and re.fullmatch(r"\d{3}", w[0]) and w[1] - prev[3] < 1.6 * dw):
            out[-1] = [prev[0] + w[0], prev[1], prev[2], w[3], max(prev[4], w[4]), prev[5] + [(w[0], w[1], w[3])]]
        else:
            out.append(list(w[:5]) + [[(w[0], w[1], w[3])]])
    return out


def parse_page(page):
    """Rows of a part-A page: y, label text and value tokens (joined), plus columns."""
    lines, h = lines_of(page["words"])
    widths = sorted((w[3] - w[1]) / len(w[0]) for w in page["words"] if re.fullmatch(r"\d{2,}", w[0]))
    dw = widths[len(widths) // 2] if widths else h * .7
    rows = []
    for y, ws in lines:
        toks = joined_tokens(ws, dw)
        label_words = [w for w in ws if not is_value(w[0]) and (not toks or w[3] < toks[0][1])]
        label = " ".join(w[0] for w in label_words)
        if len(toks) >= 3 or (classify_label(label) and len(toks) >= 1):
            rows.append({"y": y, "label": label, "toks": toks})
    if len(rows) < 10:
        return None
    xs = sorted(t[3] for r in rows for t in r["toks"])
    clusters = []
    for x in xs:
        if clusters and x - clusters[-1][-1] <= h * 1.2:
            clusters[-1].append(x)
        else:
            clusters.append([x])
    anchors = [sorted(c)[len(c) // 2] for c in clusters if len(c) >= 3]
    def assign(anchors):
        lefts, fill = [None] * len(anchors), [0] * len(anchors)
        for r in rows:
            cells, bad = [None] * len(anchors), False
            for tk in r["toks"]:
                i = min(range(len(anchors)), key=lambda i: abs(tk[3] - anchors[i])) if anchors else None
                if i is None or abs(tk[3] - anchors[i]) > 2.5 * h or cells[i] is not None:
                    bad = True
                    continue
                cells[i] = 0 if DASH.match(tk[0]) else int(tk[0].replace(".", ""))
                fill[i] += 1
                if not DASH.match(tk[0]):
                    lefts[i] = min(lefts[i] if lefts[i] is not None else 1e9, tk[1])
            r["cells"], r["noise"] = cells, bad
        return lefts, fill

    lefts, fill = assign(anchors)
    # Specks and rule fragments form sparse spurious columns that shift the grouping.
    keep = [a for a, f in zip(anchors, fill) if f >= .2 * len(rows)]
    if len(keep) != len(anchors):
        anchors = keep
        lefts, fill = assign(anchors)
    first_y = rows[0]["y"]
    header = [w for w in page["words"] if w[4] < first_y - h * .6]
    title = " ".join(" ".join(w[0] for w in ws) for y, ws in lines if y < first_y)[:600]
    return {"rows": rows, "anchors": anchors, "lefts": lefts, "header": header, "title": title, "h": h}


def page_meta(parsed):
    t = parsed["title"]
    m = re.search(r"TAB(?:EL|LEAU)\b\D{0,40}?\b([1-4])\b", t, re.I)
    y = re.search(r"(?:JAAR|ANN[EÉ]E)\s*(19\d\d|20\d\d)", t, re.I)
    cont = bool(re.search(r"VERVOLG|SUITE", t, re.I))
    return (int(m.group(1)) if m else None), (int(y.group(1)) if y else None), cont


def target_columns(parsed, k):
    """Column indices of each target group: the k contiguous columns centred under its heading."""
    found = {}
    cols = [(l if l is not None else a - 30, a) for l, a in zip(parsed["lefts"], parsed["anchors"])]
    for cat, rx in TARGETS.items():
        heads = [w for w in parsed["header"] if rx.match(w[0])]
        if not heads or len(cols) < k:
            continue
        w = min(heads, key=lambda w: w[2])  # group title sits above sub-column labels
        cx = (w[1] + w[3]) / 2
        best = min(range(len(cols) - k + 1), key=lambda s: abs((cols[s][0] + cols[s + k - 1][1]) / 2 - cx))
        span = cols[best + k - 1][1] - cols[best][0]
        if abs((cols[best][0] + cols[best + k - 1][1]) / 2 - cx) < span / 2:
            found[cat] = list(range(best, best + k))
    return found


def align(label_rows, rows, h):
    """Map rows of a continuation page to the labelled page by vertical position.
    Pages of one table share the typeset grid; a scan shift is fitted, not assumed."""
    ys, ls = [r["y"] for r in rows], [r["y"] for r in label_rows]
    best = (0, 0)
    for step in range(-200, 201):
        d = step * .5
        hits = sum(1 for y in ys if any(abs(y + d - l) < h * .45 for l in ls))
        if hits > best[0]:
            best = (hits, d)
    mapping = {}
    for i, y in enumerate(ys):
        j = min(range(len(ls)), key=lambda j: abs(y + best[1] - ls[j]))
        if abs(y + best[1] - ls[j]) < h * .45 and j not in mapping.values():
            mapping[i] = j
    return mapping


def parse_document(doc):
    """Per edition PDF: {(table, year): {"labels": [...], "groups": [{page, start, k, values by label row}]}}.
    Groups are runs of k consecutive columns (3 per building group in tables 1/3, 4 per
    land group in tables 2/4), taken from the left of each page."""
    tables, issues, current, pages = {}, [], None, []
    for page in doc["pages"]:
        parsed = parse_page(page)
        if not parsed:
            issues.append(f"p{page['page']}: no data rows")
            continue
        table, year, cont = page_meta(parsed)
        if year is None and "-" not in doc["url"].rsplit("_", 1)[-1]:
            year = doc["edition"]  # single-year edition: the data year is the edition year
        if table and (not cont or not current or current[0] != table):
            current = (table, year if (year or not current) else current[1])
        if not current or not current[0]:
            issues.append(f"p{page['page']}: table unknown")
            continue
        pages.append((current, page["page"], parsed))
    for key, _, parsed in pages:
        labels = [r["label"] for r in parsed["rows"]]
        t = tables.setdefault(key, {"labels": None, "label_rows": None, "groups": []})
        if t["labels"] is None and labelled(labels, key[1]):
            t["labels"], t["label_rows"] = labels, parsed["rows"]
    for key, page_no, parsed in pages:
        t = tables[key]
        if t["labels"] is None:
            continue
        k = 3 if key[0] in (1, 3) else 4
        n = len(parsed["anchors"])
        if n % k:
            issues.append(f"p{page_no}: {n} columns, not a multiple of {k}")
            continue
        mapping = ({i: i for i in range(len(parsed["rows"]))} if parsed["rows"] is t["label_rows"]
                   else align(t["label_rows"], parsed["rows"], parsed["h"]))
        for s in range(0, n, k):
            vals = [None] * len(t["labels"])
            for i, j in mapping.items():
                r = parsed["rows"][i]
                cells = r["cells"][s:s + k]
                vals[j] = None if r["noise"] or any(c is None for c in cells) else tuple(cells)
            t["groups"].append({"page": page_no, "start": s, "k": k, "values": vals})
    return tables, issues


def arrondissements_present(year):
    return set(ARRONDISSEMENTS)


def arrondissements_of(province, year):
    return {a for a in ARRONDISSEMENTS if province_of(a, year) == province}


def bare_name_units(labels, year):
    """Editions before 1995 print bare upper-case names: arrondissements first, then
    their province under a name that may repeat an arrondissement's (ANTWERPEN, LUIK,
    NAMEN). A name is the province row once all that province's arrondissements
    have appeared since the previous province row."""
    import difflib
    out, seen = [], set()
    for label in labels:
        n = norm(label)
        if not n:
            out.append(None)
            continue
        if n.startswith(("belgie", "belgique", "royaume", "hetrijk", "rijk", "totaal", "total")):
            out.append(("belgium", "BE"))
            continue
        if "gewest" in n or n.startswith("region"):
            out.append(classify_label(label))
            continue
        def best(table):
            sc = [(max(difflib.SequenceMatcher(None, n, norm(x)).ratio() for x in names), code)
                  for code, names in table.items()]
            s, code = max(sc)
            return code if s >= .82 else None
        prov = best({k: v for k, v in PROVINCES.items() if (k == 20) == (year < 1995) or k not in (20, 201, 202)})
        arr = best(ARRONDISSEMENTS)
        if prov is not None and arrondissements_of(prov, year) and arrondissements_of(prov, year) <= seen:
            out.append(("province", prov))
            seen -= arrondissements_of(prov, year)
        elif arr is not None:
            out.append(("arrondissement", arr))
            seen.add(arr)
        elif prov is not None:
            out.append(("province", prov))
        else:
            out.append(None)
    return out


def units_from_labels(labels, year=None):
    prefixed = sum(bool(re.match(r"(?i)\s*(arr|prov)", l)) for l in labels)
    if prefixed >= len(labels) * .3 or year is None:
        units = [classify_label(l) for l in labels]
    else:
        units = bare_name_units(labels, year)
    seen = {}
    for u in units:
        if u:
            seen[u] = seen.get(u, 0) + 1
    return [u if u and seen[u] == 1 else None for u in units]  # a unit claimed twice is ambiguous


def labelled(labels, year):
    return sum(bool(u) for u in units_from_labels(labels, year)) >= len(labels) * .6


def check_sums(units, values, year):
    """values: list aligned with units of numeric tuples (or None). Returns per-row status."""
    idx = {u: i for i, u in enumerate(units) if u}
    ok = [None] * len(units)
    fails = []

    def total(rows):
        if any(values[i] is None for i in rows):
            return None
        return tuple(sum(values[i][f] for i in rows) for f in range(len(values[rows[0]])))

    groups = []
    provinces = {u[1] for u in units if u and u[0] == "province"}
    for p in provinces:
        kids = [idx[u] for u in idx if u[0] == "arrondissement" and province_of(u[1], year) == p]
        if kids:
            groups.append((idx[("province", p)], kids))
    regions = {u[1] for u in units if u and u[0] == "region"}
    brabant = {23: "flanders", 24: "flanders", 25: "wallonia"}
    for r in regions:
        kids = [idx[u] for u in idx if u[0] == "province" and region_of_province(u[1]) == r]
        if year < 1995:
            kids += [idx[u] for u in idx if u[0] == "arrondissement" and brabant.get(u[1]) == r]
        if r == "brussels" and ("arrondissement", 21) in idx:
            kids = [idx[("arrondissement", 21)]]
        if kids:
            groups.append((idx[("region", r)], kids))
    if ("belgium", "BE") in idx:
        top = [idx[u] for u in idx if u[0] == "region"] or [idx[u] for u in idx if u[0] == "province"] + (
            [idx[("arrondissement", 21)]] if year >= 1995 and ("arrondissement", 21) in idx else [])
        if top:
            groups.append((idx[("belgium", "BE")], top))
    for parent, kids in groups:
        if values[parent] is None:
            continue
        s = total(kids)
        if s is None:
            continue  # a child row is unreadable: this identity cannot be tested
        # Counts must add up exactly. Area and proceeds are printed rounded to whole
        # ares / thousands, so each printed figure carries up to 0.5 of rounding.
        tol = [0] * (len(values[parent]) - 2) + [.5 * (len(kids) + 1)] * 2 if len(values[parent]) == 4 else               [0, 0, .5 * (len(kids) + 1)]
        good = s is not None and all(abs(a - b) <= tl for a, b, tl in zip(s, values[parent], tol))
        for i in [parent] + kids:
            ok[i] = good if ok[i] is None else (ok[i] and good)
        if not good:
            fails.append({"parent": units[parent], "printed": values[parent], "sum": s})
    return ok, fails


NATIONAL_FILE = HERE.parent / "research/pdf-pilots/property-sales/family-consensus.json"
CATEGORIES = ["houses", "villas", "apartments", "building_land"]


def national():
    nat = {}
    for e in json.loads(NATIONAL_FILE.read_text(encoding="utf-8")):
        if e["status"] in ("accepted", "majority") and e["category"] in CATEGORIES:
            nat[(e["category"], e["year"], e["currency"])] = e
    return nat


def select_groups(cat, year, pub, priv, nat, claimed):
    """Find the column groups whose Belgium rows reproduce the released national
    figures: public + private sales (villas: herenhuizen + villa's in each table).
    Returns (pub_groups, priv_groups, currency) only if exactly one combination fits."""
    import itertools
    def belgium(t, g):
        """Printed Belgium row, or else the sum of the top-level units if all are readable."""
        units = units_from_labels(t["labels"], year)
        i = next((i for i, u in enumerate(units) if u == ("belgium", "BE")), None)
        if i is not None and g["values"][i]:
            return g["values"][i]
        levels = [[j for j, u in enumerate(units) if u and u[0] == "region"],
                  [j for j, u in enumerate(units) if u and u[0] == "province"] +
                  [j for j, u in enumerate(units) if u == ("arrondissement", 21) and year >= 1995],
                  [j for j, u in enumerate(units) if u and u[0] == "arrondissement"]]
        for top in levels:  # bold total rows read worst; arrondissement rows best
            if len(top) >= 3 and all(g["values"][j] is not None for j in top):
                if top is levels[2] and len(top) < len(arrondissements_present(year)):
                    continue
                return tuple(sum(g["values"][j][f] for j in top) for f in range(len(g["values"][top[0]])))
        return None

    gp = [(g, belgium(pub, g)) for g in pub["groups"] if id(g) not in claimed]
    gq = [(g, belgium(priv, g)) for g in priv["groups"] if id(g) not in claimed]
    gp = [x for x in gp if x[1]]
    gq = [x for x in gq if x[1]]
    n = 2 if cat == "villas" else 1
    fits = []
    for cur in ("BEF", "EUR"):
        target = nat.get((cat, year, cur))
        if not target:
            continue
        for a in itertools.combinations(gp, n):
            for b in itertools.combinations(gq, n):
                vs = [x[1] for x in a] + [x[1] for x in b]
                count = sum(v[1] for v in vs)
                proceeds = sum(v[-1] for v in vs)
                if count != target["count"] or abs(proceeds - target["proceeds"]) > len(vs) * .5 + .5:
                    continue
                if cat == "building_land" and abs(sum(v[2] for v in vs) - target["area_are"]) > len(vs) * .5 + .5:
                    continue
                fits.append((tuple(x[0] for x in a), tuple(x[0] for x in b), cur))
    return fits[0] if len(fits) == 1 else ("ambiguous" if fits else None)


def parse_phase(files, out):
    from collections import Counter, defaultdict
    docs = []
    for f in files:
        with gzip.open(f, "rt", encoding="utf-8") as fh:
            docs += json.load(fh)["documents"]
    out.mkdir(parents=True, exist_ok=True)
    nat = national()
    readings, report = [], {"documents": len(docs), "selection": Counter(), "issues": {}, "sum_identities": Counter()}
    for doc in docs:
        name = doc["url"].rsplit("/", 1)[-1]
        tables, issues = parse_document(doc)
        if issues:
            report["issues"][name] = issues[:6]
        years = sorted({y for (_, y) in tables if y})
        for year in years:
            claimed = set()
            for cat in CATEGORIES:
                tp, tq = (1, 3) if cat != "building_land" else (2, 4)
                pub, priv = tables.get((tp, year)), tables.get((tq, year))
                if not pub or not priv or not pub["labels"] or not priv["labels"]:
                    report["selection"]["table_missing"] += 1
                    continue
                sel = select_groups(cat, year, pub, priv, nat, claimed)
                if not isinstance(sel, tuple):
                    report["selection"][sel or "no_fit"] += 1
                    continue
                report["selection"]["selected"] += 1
                a, b, cur = sel
                claimed |= {id(g) for g in a + b}
                parts = []
                for t, groups in ((pub, a), (priv, b)):
                    units = units_from_labels(t["labels"], year)
                    for g in groups:
                        ok, fails = check_sums(units, g["values"], year)
                        report["sum_identities"]["failed"] += len(fails)
                        parts.append(({u: (g["values"][i], ok[i]) for i, u in enumerate(units) if u}, g["page"]))
                common = set.intersection(*(set(p[0]) for p in parts))
                for u in common:
                    comps = [p[0][u] for p in parts]
                    good = all(v is not None and ok is True for v, ok in comps)
                    vals = None
                    if all(v is not None for v, _ in comps):
                        vs = [v for v, _ in comps]
                        vals = {"sales": sum(v[1] for v in vs), "proceeds": sum(v[-1] for v in vs)}
                        if cat == "building_land":
                            vals["area_are"] = sum(v[2] for v in vs)
                    readings.append({"pdf": name, "lang": doc["lang"], "url": doc["url"], "sha256": doc.get("sha256"),
                                     "catalogue_id": doc.get("catalogue_id"), "edition": doc["edition"],
                                     "pages": sorted({p[1] for p in parts}), "year": year, "category": cat,
                                     "currency": cur, "unit": list(u), "values": vals, "checked": good})
    # Consensus over the Dutch and French PDFs (and multi-year editions) per value.
    groups = defaultdict(list)
    for r in readings:
        groups[(r["year"], r["category"], r["currency"], tuple(r["unit"]))].append(r)
    candidates, status = [], Counter()
    for (year, cat, cur, unit), rs in sorted(groups.items(), key=lambda kv: str(kv[0])):
        good = [r for r in rs if r["checked"]]
        distinct = {json.dumps(r["values"], sort_keys=True) for r in good}
        if not good:
            st = "unchecked"
        elif len(distinct) > 1:
            st = "conflict"
        else:
            st = "agreed" if len({r["pdf"] for r in good}) >= 2 else "checked_single"
        status[st] += 1
        e = {"year": year, "category": cat, "currency": cur, "unit": list(unit), "status": st,
             "readings": len(rs), "checked_readings": len(good)}
        if st in ("agreed", "checked_single"):
            e["values"] = good[0]["values"]
            e["sources"] = [{k: r[k] for k in ("url", "pdf", "lang", "edition", "pages", "sha256", "catalogue_id")}
                            for r in sorted(good, key=lambda r: (r["edition"], r["lang"]))]
        candidates.append(e)
    report["consensus"] = status
    report["years_selected"] = sorted({(c["category"], c["year"]) for c in candidates if c["status"] != "unchecked"})
    report = json.loads(json.dumps(report, default=list))
    (out / "regional-readings.json").write_text(json.dumps(readings) + "\n")
    (out / "regional-candidates.json").write_text(json.dumps(candidates, indent=1) + "\n")
    (out / "regional-report.json").write_text(json.dumps(report, indent=1) + "\n")
    print(json.dumps({k: report[k] for k in ("documents", "selection", "sum_identities", "consensus")}))
    return candidates, report


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    o = sub.add_parser("ocr")
    o.add_argument("audit")
    o.add_argument("--out", type=Path, required=True)
    o.add_argument("--shard", type=int, default=0)
    o.add_argument("--shards", type=int, default=1)
    o.add_argument("--minutes", type=float, default=50)
    o.add_argument("--only", nargs="*", default=[])
    p = sub.add_parser("parse")
    p.add_argument("files", nargs="+")
    p.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    if a.cmd == "ocr":
        a.out.mkdir(parents=True, exist_ok=True)
        ocr_phase(a.audit, a.out, a.shard, a.shards, a.minutes, set(a.only))
    else:
        parse_phase([f for pattern in a.files for f in glob.glob(pattern)], a.out)




if __name__ == "__main__":
    main()
