#!/usr/bin/env python3
"""Read-only bounded audit of the published Statbel monthly bankruptcy files.
No arbitrary URLs, no extraction to disk of ZIP members, no formula execution.
No claim that row totals are additive before the dimensions are understood.
"""
import argparse
import csv
import hashlib
import importlib.util
import io
import json
import tempfile
import zipfile
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("pilot", HERE / "inspect-structured-statbel.py")
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)
# Larger reviewed aggregate files, with explicit bounded CI-only budgets.
pilot.MAX_DOWNLOAD = 96 * 1024 * 1024
pilot.MAX_EXPANDED = 768 * 1024 * 1024
pilot.MAX_MEMBER = 512 * 1024 * 1024
MAX_ROWS = 2_000_000
MAX_COLUMNS = 64
MAX_CELL = 32768
MAX_DISTINCT = 3000
SOURCES = {
    "xlsx": "https://statbel.fgov.be/sites/default/files/files/opendata/BRI_Nace/TF_BANKRUPTCIES%282025%29.xlsx",
    "zip": "https://statbel.fgov.be/sites/default/files/files/opendata/BRI_Nace/TF_BANKRUPTCIES%282025%29.zip",
}


def clean(value):
    s = "" if value is None else str(value)
    if len(s) > MAX_CELL or any(ord(c) < 32 and c not in "\t\r\n" for c in s):
        raise ValueError("oversized or non-text cell")
    return s


def profile(rows, *, padded=False):
    """Streaming evidence only; never infer additive measures or unique grain."""
    it = iter(rows)
    header = next(it, [])
    if padded:
        while header and header[-1] == "":
            header.pop()
    if not header or len(header) > MAX_COLUMNS or not all(header) or len(set(header)) != len(header):
        raise ValueError("missing, empty, duplicate or oversized header")
    counts = [Counter() for _ in header]
    capped = [False for _ in header]
    missing = [0 for _ in header]
    samples = []
    n = blank = 0
    digest = hashlib.sha256()
    for row in it:
        n += 1
        if n > MAX_ROWS:
            raise ValueError("row cap exceeded")
        if padded:
            if any(row[len(header):]):
                raise ValueError("nonempty cell outside header")
            row = (row + [""] * len(header))[:len(header)]
        if len(row) != len(header):
            raise ValueError("ragged record")
        if not any(row):
            blank += 1
            continue
        if len(samples) < 4:
            samples.append(row)
        digest.update((json.dumps(row, ensure_ascii=False, separators=(",", ":"))+"\n").encode())
        for i, v in enumerate(row):
            if not v:
                missing[i] += 1
            elif v in counts[i] or len(counts[i]) < MAX_DISTINCT:
                counts[i][v] += 1
            else:
                capped[i] = True
    return {"columns": header, "rows": n-blank, "blank_rows": blank, "complete": True,
            "ordered_text_rows_sha256": digest.hexdigest(), "sample_rows": samples,
            "column_profiles": {k: {"distinct_lower_bound": len(c), "distinct_capped": capped[i],
                                   "missing": missing[i], "top_values": c.most_common(12),
                                   **({"values": sorted(c)} if not capped[i] and len(c) <= 35 else {})}
                                for i, (k,c) in enumerate(zip(header,counts))}}


def text_rows(z, member, encoding, delimiter):
    with z.open(member) as f, io.TextIOWrapper(f, encoding=encoding, errors="strict", newline="") as t:
        for row in csv.reader(t, delimiter=delimiter, strict=True):
            if len(row) > MAX_COLUMNS:
                raise ValueError("column cap exceeded")
            yield [clean(x) for x in row]


def inspect_zip(path):
    members = pilot.validate_archive(path)
    files = [m["name"] for m in members if m["name"].lower().endswith((".txt",".csv",".tsv"))]
    if len(files) != 1:
        raise ValueError("expected one delimited data member, found "+repr(files))
    member = files[0]
    with zipfile.ZipFile(path) as z:
        with z.open(member) as raw:
            sample = raw.read(65536)
        encodings = ["utf-16"] if sample.startswith((b"\xff\xfe",b"\xfe\xff")) else ["utf-8-sig","cp1252"]
        for encoding in encodings:
            try:
                # Decode a bounded prefix, ignoring only an incomplete final multibyte character.
                import codecs
                prefix = codecs.getincrementaldecoder(encoding)(errors="strict").decode(sample, final=False)
                lines = prefix.splitlines()
                dialect = csv.Sniffer().sniff("\n".join(lines[:10]), delimiters="|;\t,")
                result = profile(text_rows(z,member,encoding,dialect.delimiter))
                return {"member":member,"encoding":encoding,"delimiter":dialect.delimiter,"profile":result,
                        "archive_members":members}
            except UnicodeDecodeError:
                continue
        raise ValueError("no supported strict full-file encoding")


def inspect_xlsx(path):
    from openpyxl import load_workbook
    pilot.validate_archive(path)
    wb = load_workbook(path, read_only=True, data_only=False, keep_links=False)
    try:
        if len(wb.worksheets)>16:
            raise ValueError("sheet cap exceeded")
        sheets = []
        for ws in wb.worksheets:
            # Sheet dimensions may be bogus. Avoid materializing all declared rows.
            # Audit schema of each sheet, not a claim of full workbook parity.
            rows = []
            for row in ws.iter_rows(min_row=1,max_row=5,min_col=1,max_col=min(ws.max_column or MAX_COLUMNS,MAX_COLUMNS)):
                if any(c.data_type in ("f","e") for c in row):
                    raise ValueError("formula or error in inspected cells")
                values = [clean(c.value) for c in row]
                while values and values[-1]=="":
                    values.pop()
                rows.append(values)
            sheets.append({"name":ws.title,"declared_rows":ws.max_row,"declared_columns":ws.max_column,
                           "sample_rows":rows,"complete":False})
        return {"sheets":sheets,"note":"Sample only. Declared dimensions are not row counts."}
    finally:
        wb.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True)
    args = parser.parse_args()
    report = {"dataset_id":"national:NodeID4027","status":"review_only","publication_allowed":False,"sources":{}}
    with tempfile.TemporaryDirectory() as tmp:
        for kind,url in SOURCES.items():
            entry = {"url":url}
            target = Path(tmp)/("bankruptcies."+kind)
            try:
                n = pilot.download(url,target)
                entry.update({"bytes":n,"sha256":hashlib.file_digest(target.open("rb"),"sha256").hexdigest()})
                entry.update(inspect_zip(target) if kind=="zip" else inspect_xlsx(target))
                entry["status"]="inspected"
            except (OSError,ValueError,zipfile.BadZipFile,csv.Error) as exc:
                entry.update({"status":"unavailable","error":str(exc)[:500]})
            report["sources"][kind]=entry
    args.out.parent.mkdir(parents=True,exist_ok=True)
    data=json.dumps(report,ensure_ascii=False,indent=2)+"\n"
    args.out.write_text(data,encoding="utf-8")
    print(data)
    if report["sources"]["zip"]["status"]!="inspected":
        raise SystemExit("Full ZIP inspection failed; no data claim.")


if __name__=="__main__":
    main()
