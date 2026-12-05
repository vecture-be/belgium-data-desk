#!/usr/bin/env python3
"""Read-only, bounded inspection of selected public Statbel distributions.

No user-provided network URLs, no archive extraction, no formula evaluation,
no publication. This pilot establishes source structure before reconciliation.
"""
import argparse
import csv
import hashlib
import io
import json
import re
import tempfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import urlparse

MAX_DOWNLOAD = 32 * 1024 * 1024
MAX_EXPANDED = 128 * 1024 * 1024
MAX_MEMBER = 64 * 1024 * 1024
MAX_MEMBERS = 256
SOURCES = {
    "region-xlsx": ("national:NodeID672", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20per%20gewest/immo_by_region.xlsx"),
    "region-zip": ("national:NodeID672", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20per%20gewest/immo_by_region.zip"),
    "province-xlsx": ("national:NodeID673", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20provincie/immo_by_province.xlsx"),
    "province-zip": ("national:NodeID673", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20provincie/immo_by_province.zip"),
    "municipality-1973-xlsx": ("national:NodeID1568", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20per%20gemeenten%20%281973-1979%29/immo_by_municipality_1970-1979.xlsx"),
    "municipality-1973-zip": ("national:NodeID1568", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20per%20gemeenten%20%281973-1979%29/immo_by_municipality_1970-1979.zip"),
    "national-xlsx": ("national:NodeID671", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20-%20Belgi%C3%AB/immo_national.xlsx"),
    "national-zip": ("national:NodeID671", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20-%20Belgi%C3%AB/immo_national.zip"),
    "district-xlsx": ("national:NodeID674", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20per%20arrondissement/immo_by_district.xlsx"),
    "district-zip": ("national:NodeID674", "https://statbel.fgov.be/sites/default/files/files/opendata/Verkoop%20van%20onroerende%20goederen%20per%20arrondissement/immo_by_district.zip"),
}


def approved(url):
    u = urlparse(url)
    return u.scheme == "https" and u.hostname == "statbel.fgov.be" and not u.username and not u.password and u.port in (None, 443)


class OfficialRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not approved(newurl):
            raise ValueError("redirect outside approved Statbel host")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url, target):
    if not approved(url):
        raise ValueError("source URL not approved")
    opener = urllib.request.build_opener(OfficialRedirect())
    req = urllib.request.Request(url, headers={"User-Agent": "Belgium-Data-Desk-QA/1.0 (+https://data.vecture.be)"})
    n = 0
    with opener.open(req, timeout=30) as r, target.open("wb") as out:
        if not approved(r.geturl()):
            raise ValueError("final URL not approved")
        size = r.headers.get("Content-Length")
        if size and int(size) > MAX_DOWNLOAD:
            raise ValueError("download exceeds cap")
        while True:
            chunk = r.read(64 * 1024)
            if not chunk:
                break
            n += len(chunk)
            if n > MAX_DOWNLOAD:
                raise ValueError("download exceeds cap")
            out.write(chunk)
    return n


def validate_archive(path):
    if path.stat().st_size > MAX_DOWNLOAD:
        raise ValueError("compressed archive exceeds cap")
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
        if len(infos) > MAX_MEMBERS:
            raise ValueError("too many archive members")
        seen = set()
        total = 0
        for i in infos:
            p = PurePosixPath(i.filename)
            if p.is_absolute() or ".." in p.parts or "\\" in i.filename or i.filename in seen or ":" in i.filename:
                raise ValueError("unsafe or duplicate archive member")
            seen.add(i.filename)
            if i.flag_bits & 1:
                raise ValueError("encrypted archive member")
            if i.file_size > MAX_MEMBER:
                raise ValueError("archive member exceeds cap")
            total += i.file_size
            if total > MAX_EXPANDED:
                raise ValueError("expanded archive exceeds cap")
        return [{"name": i.filename, "bytes": i.file_size, "compressed_bytes": i.compress_size} for i in infos]


def cell(v):
    if v is None or isinstance(v, (int, float, bool)):
        return v
    return str(v)[:200]


def inspect(path):
    from openpyxl import load_workbook
    members = validate_archive(path)
    names = {m["name"] for m in members}
    report = {"sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "compressed_bytes": path.stat().st_size,
              "archive_members": members[:30], "archive_member_count": len(members)}
    if "xl/workbook.xml" in names and "[Content_Types].xml" in names:
        # read_only and data_only: never execute formulas; explicit sheet/row/column bounds.
        wb = load_workbook(path, read_only=True, data_only=True, keep_links=False)
        try:
            if len(wb.worksheets) > 64:
                raise ValueError("too many worksheets")
            sheets = []
            for ws in wb.worksheets:
                rows = [[cell(v) for v in row] for row in ws.iter_rows(min_row=1, max_row=8, min_col=1, max_col=min(ws.max_column or 64, 64), values_only=True)]
                sheets.append({"name": ws.title, "declared_rows": ws.max_row, "declared_columns": ws.max_column,
                               "first_rows": rows, "sample_only": True})
            report.update({"actual_format": "XLSX", "sheets": sheets})
        finally:
            wb.close()
    else:
        samples = []
        with zipfile.ZipFile(path) as z:
            for info in z.infolist():
                if not re.search(r"\.(?:csv|tsv|txt)$", info.filename, re.I):
                    continue
                with z.open(info) as f:
                    data = f.read(65536)
                encoding = "utf-8-sig"
                if data.startswith((b"\xff\xfe", b"\xfe\xff")):
                    encoding = "utf-16"
                try:
                    text = data.decode(encoding, errors="strict")
                except UnicodeDecodeError:
                    encoding = "cp1252"
                    text = data.decode(encoding, errors="replace")
                if "\x00" in text or any(ord(c) < 32 and c not in "\t\r\n" for c in text[:4096]):
                    samples.append({"name": info.filename, "error": "non-delimited binary content"})
                    continue
                # A bounded prefix may end in a partial record. Report raw samples,
                # not a row count or verified schema for the full file.
                lines = text.splitlines()
                if len(data) < info.file_size and lines:
                    lines = lines[:-1]
                try:
                    dialect = csv.Sniffer().sniff("\n".join(lines[:10]), delimiters=",;\t|")
                    rows = [[cell(v) for v in row[:64]] for row in list(csv.reader(lines[:8], dialect))]
                    samples.append({"name": info.filename, "encoding": encoding, "delimiter": dialect.delimiter, "first_rows": rows, "sample_only": True})
                except csv.Error:
                    samples.append({"name": info.filename, "encoding": encoding, "error": "no reliable delimiter in sample"})
                if len(samples) >= 16:
                    break
        report.update({"actual_format": "ZIP", "tabular_samples": samples})
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--source", choices=list(SOURCES), action="append")
    args = parser.parse_args()
    reports = []
    with tempfile.TemporaryDirectory() as tmp:
        for key in args.source or ("national-xlsx", "national-zip", "district-xlsx", "district-zip"):
            record_id, url = SOURCES[key]
            row = {"key": key, "dataset_id": record_id, "source_url": url, "publication_allowed": False}
            try:
                target = Path(tmp) / (key + (".xlsx" if key.endswith("xlsx") else ".zip"))
                download(url, target)
                row.update(inspect(target))
                row["status"] = "inspected"
            except (OSError, ValueError, zipfile.BadZipFile) as exc:
                row.update({"status": "unavailable", "error": str(exc)[:300]})
            reports.append(row)
    result = {"status": "review_only", "note": "Dimensions are publisher/workbook declarations; samples are not complete counts or proof of historical comparability.", "sources": reports}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=False))
    if not any(r["status"] == "inspected" for r in reports):
        raise SystemExit("No official source could be inspected; no successful source claim.")


if __name__ == "__main__":
    main()
