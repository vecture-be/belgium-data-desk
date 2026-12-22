#!/usr/bin/env python3
"""Recover count-only OCR evidence from Dec 1 regional-result artifact 15499446880.
No existing PDF preview rows are changed or newly released. The archived
readings predate the documented Verviers/Waremme identity correction.
Usage: python scripts/recover-regional-count-evidence.py regional-result.zip
       verified-structured-property.zip --out regional-count-evidence-v1.json
"""
import argparse
from collections import defaultdict, Counter
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZipFile

SCOPES = ['houses', 'apartments', 'building_land']
OLD_TO_CORRECTED = {63:64, 64:63}
READINGS_SHA = '713eb19ae2a86d7f519a9fbc6bb1a6443476286baacc2dfc48cffafd09dd0524'
MANIFEST_SHA = 'e81fe22586cbdee04fb79e4ea19dd004d6cf3aa961fa71674b9b9d3f3e4c5f13'

def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'), sort_keys=True) + '\n'

def build(raw, manifest, shards):
    groups = defaultdict(list)
    for r in raw:
        kind, unit = r['unit']
        if kind != 'arrondissement' or r['category'] not in SCOPES:
            continue
        area = f'{OLD_TO_CORRECTED.get(unit, unit)}000'
        if area not in shards:
            continue
        groups[(area, r['year'], r['category'], r['currency'])].append(r)
    sources, rows, audit = [], [], Counter()
    seen_keys=set()
    for (area, year, scope, currency), readings in sorted(groups.items()):
        if any(r['checked'] for r in readings):
            continue
        key=(area,year,scope)
        if key in seen_keys:
            raise ValueError(f'Currency-ambiguous count evidence: {key}')
        seen_keys.add(key)
        if not manifest['first_year'] <= year <= manifest['last_year']:
            raise ValueError(f'Out-of-snapshot year: {year}')
        s=shards[area]['counts'][scope]
        i=(year-manifest['first_year'])*len(manifest['periods'])+manifest['periods'].index('Y')
        x=s['xlsx'][i]; z=s['zip_overrides'].get(str(i), x)
        evidence=[]
        for r in sorted(readings, key=lambda a:(a['sha256'],a['pages'])):
            source={k:r[k] for k in ('url','sha256','edition','lang','pages','catalogue_id')}
            assert source['url'].startswith('https://doc.statbel.fgov.be/publications/S440.A1/')
            assert len(source['sha256'])==64 and all(c in '0123456789abcdef' for c in source['sha256'])
            assert source['edition']>=year and source['pages'] and min(source['pages'])>=1
            if source not in sources: sources.append(source)
            count=None if r['values'] is None else r['values']['sales']
            assert count is None or type(count) is int and count>=0
            evidence.append([sources.index(source),count])
        if len({sources[e[0]]['sha256'] for e in evidence})!=len(evidence):
            raise ValueError(f'Duplicate PDF evidence for {key}')
        vals=[v for _,v in evidence if v is not None]
        if not vals: status='no_numeric_reading'
        elif x is None or z is None or x!=z: status='structured_missing_or_disagree'
        elif any(v!=x for v in vals): status='ocr_disagrees'
        else: status='match_two_pdf' if len(vals)>=2 else 'match_one_pdf'
        audit[status]+=1
        rows.append([int(area[:2]),year,SCOPES.index(scope),evidence])
    return {'version':'2026-12-14.1','source_run':46664084038,'source_artifact':15499446880,'structured_version':manifest['version'],'scopes':SCOPES,'sources':sources,'rows':rows,'audit':dict(audit)}

def main():
    p=argparse.ArgumentParser()
    p.add_argument('regional_zip',type=Path)
    p.add_argument('structured_zip',type=Path)
    p.add_argument('--out',type=Path,required=True)
    a=p.parse_args()
    with ZipFile(a.regional_zip) as z:
        raw_bytes=z.read('regional-readings.json')
        if sha256(raw_bytes).hexdigest()!=READINGS_SHA: raise ValueError('Unreviewed OCR artifact')
        raw=json.loads(raw_bytes)
    with ZipFile(a.structured_zip) as z:
        manifest_bytes=z.read('manifest.json')
        if sha256(manifest_bytes).hexdigest()!=MANIFEST_SHA: raise ValueError('Unreviewed structured manifest')
        m=json.loads(manifest_bytes);shards={}
        for area,meta in m['datasets']['national:NodeID674']['areas'].items():
            b=z.read(meta['file']);assert sha256(b).hexdigest()==meta['sha256'],area
            v=json.loads(b);assert v['area']==area and v['dataset_id']=='national:NodeID674' and v['version']==m['version']
            shards[area]=v
    data=build(raw,m,shards)
    data['readings_sha256']=READINGS_SHA
    data['structured_manifest_sha256']=MANIFEST_SHA
    a.out.write_text(encode(data),encoding='utf-8')
    print(json.dumps({'audit':data['audit'],'rows':len(data['rows']),'sources':len(data['sources']),'sha256':sha256(a.out.read_bytes()).hexdigest()}))
if __name__=='__main__':main()
