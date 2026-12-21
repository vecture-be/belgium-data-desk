"""Rebuild reviewed annual FPS Finance tables from a local source cache (openpyxl)."""
import csv
import hashlib
import io
import json
import sys
import unicodedata
import zipfile
from pathlib import Path
from urllib.request import urlretrieve

import openpyxl

root = Path(__file__).resolve().parents[1]
cache = Path(sys.argv[1])
cache.mkdir(exist_ok=True, parents=True)
registry = json.loads((root / 'public/statbel/places-v1.json').read_text())['places']
base = 'https://opendata.fin.belgium.be/download/datasets/fb6485c0-5ed8-11ee-b9b4-0050569393d1_'
book = 'https://financien.belgium.be/sites/default/files/Statistieken_SD/open-data/1-3-20-GemiddeldeEnMedianeHuurwaardenWoningenGemeenten-LoyersMoyensEtMediansHabitationsCommunes.xlsx'
sources = {}


def source(name, url):
    path = cache / name
    if not path.exists():
        urlretrieve(url, path)
    sources[name] = dict(url=url, sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    return path


def norm(name):
    return ''.join(c for c in unicodedata.normalize('NFD', name.lower()) if c.isalnum())


def number(value):
    n = float(value)
    if not 0 <= n < 1e9:
        raise ValueError(value)
    return int(n) if n.is_integer() else n


def annual(year):
    data = {}
    codes = set()
    with zipfile.ZipFile(source(f'a{year}.zip', f'{base}{year}1231_csv_NA_01000.zip')) as z:
        for level in ('National', 'Regional', 'Provincial', 'Arrondissement', 'Municipality'):
            f = z.open(f'{level}WideRealEstateRentsAnnual_{year}1231.csv')
            rows = csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'), delimiter=';')
            for r in rows:
                if r['RegistrationType'] != 'HousingRegistration' or r['TakerType'] != 'TOTAL':
                    continue
                code = r['NISCode']
                if level == 'Provincial' and code == '04000':  # Brussels has no province
                    continue
                if level == 'Municipality':
                    codes.add(code)
                    if code not in registry:
                        continue
                if level == 'Arrondissement' and year == 2025:
                    districts[code] = [r['NameDut'], r['NameFre']]
                kind = {'NaturalPerson': 'private', 'TOTAL': 'all', 'LegalPerson': 'legal', 'Mixed': 'mixed'}[r['LessorType']]
                row = data.setdefault(code, {})
                if kind in row:
                    raise ValueError((year, code, kind))
                n = int(r['RentsNumber']) if r['RentsNumber'] else None
                if kind in ('legal', 'mixed'):
                    row[kind] = n
                    continue
                quantiles = [number(r[k]) if r[k] else None for k in ('RentP25', 'RentP50', 'RentP75', 'TotalRentP50')]
                if any(x is not None for x in quantiles[:3]):
                    a, b, c = quantiles[:3]
                    if not n or not 0 <= a <= b <= c:
                        raise ValueError((year, code, quantiles))
                row[kind] = [n, *quantiles]
    if len(codes) != (589 if year < 2019 else 581 if year < 2025 else 565):
        raise ValueError(year)
    if year == 2025 and codes != set(registry):
        raise ValueError('municipal registry mismatch')
    return data


districts = {}
years = {y: annual(y) for y in range(2016, 2026)}
if years[2025]['01000']['private'] != [151635, 700, 850, 1050, 900] or years[2025]['01000']['all'][:3] != [230278, 595, 800]:
    raise ValueError('check edition and national controls')
names = {norm(p['nl']): k for k, p in registry.items()}
names['beverenkruibekezwijndrec'] = '46030'  # truncated NL workbook name
if registry['46030']['nl'] != 'Beveren-Kruibeke-Zwijndrecht':
    raise ValueError('check truncated name')
sheet = openpyxl.load_workbook(source('rent.xlsx', book), read_only=True, data_only=True)['NL_data']
rows = iter(sheet.values)
if next(rows)[11] != 'Mediane huurprijs' or next(rows)[11:20] != tuple(range(2017, 2026)):
    raise ValueError('workbook header changed')
seen = set()
for name, kind, *cells in rows:
    if not kind or norm(name) not in names:
        continue
    code = names[norm(name)]
    field = {'Appartement': 'apartment', 'Huis': 'house'}[kind]
    if (code, field) in seen:
        raise ValueError(name)
    seen.add((code, field))
    for year, value in enumerate(cells[9:18], 2017):
        if code in years[year]:
            years[year][code][field] = value if value in ('ND', 'NC', None) else number(value)
if len(seen) != 1130:
    raise ValueError(len(seen))
out = root / 'public/rents'
out.mkdir(exist_ok=True)
for year, table in years.items():
    compact = {key: [row[k] for k in ('private','all','legal','mixed')] +
               [row.get('house'), row.get('apartment')] for key, row in table.items()}
    (out / f'{year}.json').write_text(json.dumps(compact, sort_keys=True, separators=(',', ':')) + '\n')
(out / 'sources.json').write_text(json.dumps(dict(sources=sources, districts=districts), indent=2, sort_keys=True) + '\n')
