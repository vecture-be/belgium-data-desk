"""Rebuild FPS Finance quarterly housing evidence alongside reviewed annual editions."""
import csv
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path
from urllib.request import urlretrieve

ROOT = Path(__file__).resolve().parents[1] / 'public/rents'
SOURCE = 'https://opendata.fin.belgium.be/download/datasets/84d5f470-51ca-11eb-8a67-3448ed25ad7c_'
LEVELS = ('National', 'Regional', 'Provincial', 'Arrondissement', 'Municipality')


def read_quarter(path, date, annual):
    rows = {}
    with zipfile.ZipFile(path) as archive:
        for level in LEVELS:
            member = f'{level}WideRealEstateRents_{date}.csv'
            with archive.open(member) as f:
                records = csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'), delimiter=';')
                for r in records:
                    code = r['NISCode']
                    if code not in annual or (level == 'Provincial' and code == '04000'):
                        continue
                    if r['RegistrationType'] != 'HousingRegistration' or r['TakerType'] != 'TOTAL':
                        continue
                    if r['LessorType'] not in ('NaturalPerson', 'TOTAL'):
                        continue
                    key = (code, int(r['LessorType'] == 'TOTAL'))
                    if key in rows:
                        raise ValueError(('duplicate', date, key))
                    n = int(r['RentsNumber']) if r['RentsNumber'] else None
                    price = None
                    if r['RentP50']:
                        lo, m, hi = (float(r[k]) for k in ('RentP25', 'RentP50', 'RentP75'))
                        if not n or not 0 <= lo <= m <= hi < 1e9 or m <= 0:
                            raise ValueError(('invalid quantiles', date, key))
                        price = int(m) if m.is_integer() else m
                    rows[key] = [n, price]
    if set(rows) != {(k, i) for k in annual for i in range(2)}:
        raise ValueError(('annual and quarterly areas differ', date, len(rows), len(annual)))
    return rows


def build(cache, year):
    annual = json.loads((ROOT / f'{year}.json').read_text())
    quarters, editions = [], []
    for end in ('0331', '0630', '0930', '1231'):
        date = f'{year}{end}'
        url = f'{SOURCE}{date}_csv_NA_01000.zip'
        path = cache / f'q{date}.zip'
        if not path.exists():
            urlretrieve(url, path)
        quarters.append(read_quarter(path, date, annual))
        editions.append(dict(url=url, sha256=hashlib.sha256(path.read_bytes()).hexdigest()))
    data = {}
    for code, row in annual.items():
        data[code] = []
        for i in range(2):
            cells = [q[code, i] for q in quarters]
            if all(n is not None for n, _ in cells) and sum(n for n, _ in cells) != row[i][0]:
                raise ValueError(('annual count mismatch', year, code, i, cells, row[i]))
            data[code].append(cells)
    return dict(year=year, editions=editions, data=data)


if __name__ == '__main__':
    cache = Path(sys.argv[1])
    cache.mkdir(parents=True, exist_ok=True)
    for year in range(2016, 2026):
        result = build(cache, year)
        (ROOT / f'quarters-{year}.json').write_text(
            json.dumps(result, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n')
