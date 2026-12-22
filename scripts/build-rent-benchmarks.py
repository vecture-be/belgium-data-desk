"""Rebuild from the Statbel ZIPs in docs/residential-rents.md. Requires pyshp 3."""
import csv
import hashlib
import io
import json
import math
import sys
import zipfile
from pathlib import Path

import shapefile

ROOT = Path(__file__).resolve().parents[1] / 'public'
GEO = 'https://statbel.fgov.be/sites/default/files/files/opendata/Statistische%20sectoren/sh_statbel_statistical_sectors_31370_20250101.shp.zip'
CPI = 'https://statbel.fgov.be/sites/default/files/files/opendata/Consumptieprijsindex%20en%20gezondheidsindex/CPI%20All%20base%20years.zip'


def adjacent(path):
    # Shared undirected line segments in Belgian Lambert 72. Point contacts
    # never count. Remove matched sector interiors as we stream the rings.
    edges = {}
    neighbours = {}
    with shapefile.Reader(str(path)) as reader:
        for record in reader.iterShapeRecords(fields=['CNIS5_2025']):
            code = record.record[0]
            neighbours.setdefault(code, set())
            shape = record.shape
            ends = list(shape.parts) + [len(shape.points)]
            for start, end in zip(ends, ends[1:]):
                ring = shape.points[start:end]
                if ring[0] != ring[-1]:
                    raise ValueError('unclosed ring')
                for a, b in zip(ring, ring[1:]):
                    if a == b:
                        continue
                    key = (a, b) if a < b else (b, a)
                    other = edges.pop(key, None)
                    if other is None:
                        edges[key] = code
                    elif code != other:
                        neighbours[other].add(code)
                        neighbours[code].add(other)
    registry = json.loads((ROOT / 'statbel/places-v1.json').read_text())['places']
    if set(neighbours) != set(registry) or not all(neighbours.values()):
        raise ValueError('check NIS coverage')
    return {k: sorted(v) for k, v in neighbours.items()}


def monthly(path):
    values = {}
    with zipfile.ZipFile(path) as archive:
        name, = archive.namelist()
        with archive.open(name) as f:
            for r in csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'), delimiter='|'):
                year, month = int(r['NM_YR']), int(r['NM_MTH'])
                if r['NM_BASE_YR'] != '2013' or not 2016 <= year <= 2025:
                    continue
                key = year, month
                value = float(r['MS_CPI_IDX'])
                if key in values or not math.isfinite(value) or value <= 0 or not 1 <= month <= 12:
                    raise ValueError(key)
                values[key] = value
    return {y: [values[y, m] for m in range(1, 13)] for y in range(2016, 2026)}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


if __name__ == '__main__':
    geo, cpi = map(Path, sys.argv[1:])
    result = dict(boundaries=GEO, boundaries_sha256=digest(geo), neighbours=adjacent(geo),
                  cpi=CPI, cpi_sha256=digest(cpi), monthly_cpi_2013=monthly(cpi))
    (ROOT / 'rents/benchmarks.json').write_text(json.dumps(result, sort_keys=True, separators=(',', ':')) + '\n')
