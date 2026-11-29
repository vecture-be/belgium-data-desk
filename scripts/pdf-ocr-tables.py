"""Conservative page-level table candidates from digital and scanned PDFs."""
import csv
import io
import re
import statistics
import subprocess
import tempfile
from pathlib import Path

# Preserve printed numbers rather than guessing Belgian decimal/thousands conventions.
NUMERIC = re.compile(r"[+\-−]?\d[\d.,\u00a0 ]*%?\Z")


def numeric(s):
    return bool(NUMERIC.fullmatch(s.strip()))


def ocr_words(page, languages="nld+fra+eng"):
    # pdfplumber renders through PDFium; bound pixel count before allocating.
    dpi = min(300, int(72 * (16_000_000 / max(1, page.width * page.height)) ** .5))
    if dpi < 90:
        raise ValueError("page too large to render safely")
    with tempfile.TemporaryDirectory() as tmp:
        img = Path(tmp) / "page.png"
        page.to_image(resolution=dpi).original.save(img)
        result = subprocess.run(
            ["tesseract", str(img), "stdout", "-l", languages, "--psm", "6", "tsv"],
            capture_output=True, timeout=60, check=True, text=True, encoding="utf-8")
    words = []
    for r in csv.DictReader(io.StringIO(result.stdout), delimiter="\t", quoting=csv.QUOTE_NONE):
        if r["level"] != "5" or not r["text"].strip():
            continue
        x, y, w, h = [int(r[k]) * 72 / dpi for k in ("left", "top", "width", "height")]
        words.append(dict(text=r["text"], x0=x, x1=x+w, top=y, bottom=y+h,
                          confidence=float(r["conf"])))
    return words


def lines_from_words(words):
    """Cluster by vertical centre, not OCR paragraph/line IDs."""
    if not words:
        return []
    height = statistics.median(max(1, w["bottom"]-w["top"]) for w in words)
    rows = []
    for w in sorted(words, key=lambda w: ((w["top"]+w["bottom"])/2,w["x0"])):
        y = (w["top"]+w["bottom"])/2
        if not rows or abs(y-rows[-1][0]) > height*.48:
            rows.append([y, [w]])
        else:
            row = rows[-1]
            row[0] = (row[0]*len(row[1])+y)/(len(row[1])+1)
            row[1].append(w)
    return [sorted(r[1], key=lambda w:w["x0"]) for r in rows]


def numeric_groups(row):
    """Only join adjacent digit groups if the gap is small and the next token
    is exactly three digits. Raw word coordinates remain in the page evidence."""
    result = []
    for w in row:
        if not numeric(w["text"]):
            result.append(dict(w))
            continue
        prev = result[-1] if result else None
        h = max(1,w["bottom"]-w["top"])
        if (prev and numeric(prev["text"]) and re.fullmatch(r"\d{3}",w["text"])
                and 0 <= w["x0"]-prev["x1"] <= h*.32):
            prev["text"] += " " + w["text"]
            prev["x1"] = w["x1"]
        else:
            result.append(dict(w))
    return result


def aligned_tables(words):
    """Detect repeated right-aligned numeric columns in consecutive rows.
    Returns proposals, not semantic headers or validated measurements."""
    lines = lines_from_words(words)
    groups = [numeric_groups(row) for row in lines]
    blocks, current = [], []
    for row in groups:
        nums = [w for w in row if numeric(w["text"])]
        if len(nums) >= 3:
            current.append(row)
        else:
            if len(current) >= 3:
                blocks.append(current)
            current = []
    if len(current) >= 3:
        blocks.append(current)
    tables = []
    for block in blocks:
        heights = [max(1,w["bottom"]-w["top"]) for row in block for w in row]
        tol = max(2,statistics.median(heights)*.65)
        clusters = []
        for x in sorted(w["x1"] for row in block for w in row if numeric(w["text"])):
            if clusters and abs(x-statistics.median(clusters[-1])) <= tol:
                clusters[-1].append(x)
            else:
                clusters.append([x])
        anchors = [statistics.median(c) for c in clusters if len(c) >= max(3,len(block)*.6)]
        if len(anchors) < 3:
            continue
        rows, evidence = [], []
        for row in block:
            cells = [None]*len(anchors)
            labels = []
            valid = True
            for w in row:
                if not numeric(w["text"]):
                    if w["x1"] < anchors[0]-tol:
                        labels.append(w["text"])
                    # Non-numeric tokens inside the grid (e.g. dashes) remain
                    # in evidence; do not silently place them in guessed cells.
                    else:
                        valid = False
                    continue
                i = min(range(len(anchors)),key=lambda i:abs(w["x1"]-anchors[i]))
                if abs(w["x1"]-anchors[i]) > tol or cells[i] is not None:
                    valid = False
                    break
                cells[i] = w["text"]
            if valid and sum(c is not None for c in cells) >= 3:
                rows.append([" ".join(labels) or None,*cells])
                evidence.append(row)
        if len(rows) < 3:
            continue
        tables.append(dict(rows=rows, method="numeric-alignment", column_anchors_pt=anchors,
                           evidence=evidence, header_status="unresolved",
                           bbox_pt=[min(w["x0"] for r in evidence for w in r),
                                    min(w["top"] for r in evidence for w in r),
                                    max(w["x1"] for r in evidence for w in r),
                                    max(w["bottom"] for r in evidence for w in r)]))
    return tables


def extract_page(page):
    """Always retain words; prefer native grid extraction, then aligned rows."""
    words = page.extract_words() if len(page.chars) >= 30 else []
    mode = "digital" if len(words) >= 5 else "ocr"
    if mode == "ocr":
        words = ocr_words(page)
    tables = []
    if mode == "digital":
        for table in page.find_tables():
            rows = table.extract()
            if len(rows) >= 2 and max(map(len,rows), default=0) >= 2:
                tables.append(dict(rows=rows,method="native-grid",bbox_pt=list(table.bbox),
                                   header_status="unresolved"))
    if not tables:
        tables = aligned_tables(words)
    return dict(page=page.page_number,mode=mode,words=words,tables=tables,
                status="table_candidates" if tables else "no_table_candidate")
