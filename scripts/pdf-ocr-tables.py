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
        raw_anchors = [statistics.median(c) for c in clusters if len(c) >= max(3,len(block)*.6)]
        # OCR often returns "50 131" as two words that numeric_groups cannot join
        # (gap too wide), which yields one column per thousands group. Anchors
        # closer than ~6 character widths are digit groups of one printed number:
        # real column gaps are far wider. Groups are rejoined with a space, the
        # same printed form numeric_groups produces.
        widths = [(w["x1"]-w["x0"])/len(w["text"]) for row in block for w in row
                  if re.fullmatch(r"\d+", w["text"])]
        char = statistics.median(widths) if widths else tol
        groups = []
        for i, x in enumerate(raw_anchors):
            if groups and x-raw_anchors[groups[-1][-1]] < 6*char:
                groups[-1].append(i)
            else:
                groups.append([i])
        anchors = [raw_anchors[g[-1]] for g in groups]
        if len(anchors) < 3:
            continue
        rows, evidence = [], []
        for row in block:
            parts = [None]*len(raw_anchors)
            labels = []
            valid = True
            for w in row:
                if not numeric(w["text"]):
                    if w["x1"] < raw_anchors[0]-tol:
                        labels.append(w["text"])
                    # Rule-line marks carry no value; dashes and other text
                    # inside the grid remain in evidence and reject the row.
                    elif not re.fullmatch(r"[|!\[\]·•'`]+", w["text"]):
                        valid = False
                    continue
                i = min(range(len(raw_anchors)),key=lambda i:abs(w["x1"]-raw_anchors[i]))
                if abs(w["x1"]-raw_anchors[i]) > tol or parts[i] is not None:
                    valid = False
                    break
                parts[i] = w["text"]
            cells = [" ".join(parts[i] for i in g if parts[i] is not None) or None for g in groups]
            if valid and sum(c is not None for c in cells) >= 3:
                rows.append([" ".join(labels) or None,*cells])
                evidence.append(row)
        if len(rows) < 3:
            continue
        tables.append(dict(rows=rows, method="numeric-alignment", column_anchors_pt=anchors,
                           digit_group_columns_joined=len(raw_anchors)-len(anchors),
                           evidence=evidence, header_status="unresolved",
                           bbox_pt=[min(w["x0"] for r in evidence for w in r),
                                    min(w["top"] for r in evidence for w in r),
                                    max(w["x1"] for r in evidence for w in r),
                                    max(w["bottom"] for r in evidence for w in r)]))
    return tables



def gutter_tables(words):
    """Fallback for dense statistical rows with persistent whitespace gutters.

    Thousands-group gaps and intercolumn gaps can be confused. All outputs are
    proposals, carry the original geometry, and require a completeness review.
    """
    import math
    if not words:
        return []
    height=statistics.median(max(1,w["bottom"]-w["top"]) for w in words)
    blocks=[]
    current=[]
    for row in lines_from_words(words):
        y=statistics.mean((w["top"]+w["bottom"])/2 for w in row)
        count=sum(bool(re.search(r"\d",w["text"])) for w in row)
        dense=len(row)>=8 and count>=max(6,len(row)*.55)
        # Start with a year or a predominantly numerical row. Later rows
        # may have a misrecognized year but must have a stable left edge.
        first=row[0]
        year=bool(re.match(r"^[12]\d{3}\b",first["text"]))
        start=dense and (year or count>=len(row)*.75)
        continuous=current and dense and abs(first["x0"]-current[-1][1][0]["x0"])<=height*1.5 and y-current[-1][0]<=height*5
        if continuous:
            current.append((y,row))
            continue
        if len(current)>=3:
            blocks.append(current)
        current=[(y,row)] if start else []
    if len(current)>=3:
        blocks.append(current)
    result=[]
    for block in blocks:
        clean=[[w for w in row if not re.fullmatch(r"[|!\[\]{}:;]+",w["text"])] for _,row in block]
        if any(not row for row in clean):
            continue
        left=min(w["x0"] for row in clean for w in row)
        right=max(w["x1"] for row in clean for w in row)
        step=.5
        bins=math.ceil((right-left)/step)+1
        if not 10<=bins<=10000:
            continue
        coverage=[0]*bins
        for row in clean:
            occupied=set()
            for w in row:
                occupied.update(range(max(0,math.ceil((w["x0"]-left)/step)),
                                      min(bins,math.floor((w["x1"]-left)/step)+1)))
            for i in occupied:
                coverage[i]+=1
        cuts=[]
        start=None
        for i,count in enumerate(coverage+[len(clean)]):
            if count<=len(clean)*.2:
                if start is None:
                    start=i
            elif start is not None:
                # Reject narrow spaces within thousands groups.
                if (i-start)*step>=max(2,height*1.4):
                    cuts.append(left+(start+i-1)*step/2)
                start=None
        edges=[left-.1,*cuts,right+.1]
        if not 4<=len(edges)<=40:
            continue
        rows=[]
        crossings=[]
        for i,(_,row) in enumerate(block):
            cells=[[] for _ in range(len(edges)-1)]
            for w in row:
                x=(w["x0"]+w["x1"])/2
                j=next((k for k in range(len(edges)-1) if edges[k]<=x<edges[k+1]),None)
                if j is not None:
                    cells[j].append(w["text"])
                    if w["x0"]<edges[j]-1 or w["x1"]>edges[j+1]+1:
                        crossings.append({"row":i+1,"column":j+1,"word":w})
            rows.append([" ".join(cell) or None for cell in cells])
        if sum(sum(c is not None for c in r) for r in rows)<len(rows)*len(rows[0])*.65:
            continue
        result.append(dict(rows=rows,method="persistent-gutter",header_status="unresolved",
                           bbox_pt=[left,min(w["top"] for _,r in block for w in r),
                                    right,max(w["bottom"] for _,r in block for w in r)],
                           column_edges_pt=edges,crossing_tokens=crossings,
                           note="Inferred geometry; possible over/under segmentation."))
    return result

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
    if not tables:
        tables = gutter_tables(words)
    return dict(page=page.page_number,mode=mode,words=words,tables=tables,
                status="table_candidates" if tables else "no_table_candidate")
