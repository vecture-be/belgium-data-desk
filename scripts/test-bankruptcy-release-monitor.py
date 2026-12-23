#!/usr/bin/env python3
import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch

spec=importlib.util.spec_from_file_location("monitor",Path(__file__).with_name("monitor-bankruptcy-release.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

def view(start=2025*12+9):
    rows=[]
    for i in range(start,start+13):
        year,month=divmod(i,12)
        for label,v in [(None,6),("Flanders region",3),("Walloon region",2),("Brussels-Capital region",1)]:
            rows.append({"Belgium":"Belgium","Region":label,"Year":str(year),
                         "Month":f"{m.calendar.month_name[month+1]} {year}","Number of bankruptcies":float(v)})
    return {"facts":rows}

def totals(values):
    return {k:[v,0,0,0,0] for k,v in values.items()}

class MonitorTests(unittest.TestCase):
    def test_strict_view(self):
        data=view()
        a,last=m.parse_view(data)
        self.assertEqual(last,"2026-10")
        self.assertEqual(len(a),52)
        self.assertEqual(a["2026-10","country","01000","ALL"],6)
        for edit in [
            lambda r:r.pop(),
            lambda r:r.__setitem__(1,r[0].copy()),
            lambda r:r[0].update({"Number of bankruptcies":7}),
            lambda r:r[0].update({"Number of bankruptcies":True}),
            lambda r:r[0].update({"Month":"October 2024"}),
            lambda r:r[1].update({"Region":"Flanders"}),
            lambda r:r[0].update({"Number of bankruptcies":1.5}),
            lambda r:r[0].update({"extra":"unreviewed"})
        ]:
            invalid=view()
            edit(invalid["facts"])
            with self.assertRaises(ValueError):
                m.parse_view(invalid)

    def test_job_loss_view_and_gate(self):
        a,last=m.parse_view(view())
        t=totals(a)
        payload={"facts":[{"Year":ym[:4],"Month":m.calendar.month_name[int(ym[5:])]+" "+ym[:4],**dict(zip(m.JOB_FIELDS,[2,3,4,9]))} for ym in sorted({k[0] for k in a})]}
        j,jlast=m.parse_jobs_view(payload)
        for ym in j:
            t[ym,"country","01000","ALL"]=[6,2,3,4,9]
        self.assertEqual(m.validate_release(t,a,last,j,jlast)["matches"],104)
        bad=dict(t);bad[last,"country","01000","ALL"]=[6,2,3,5,10]
        self.assertEqual(m.validate_release(bad,a,last,j,jlast)["status"],"anchor_mismatch")
        self.assertEqual(m.validate_release(t,a,last,j,"2026-09")["status"],"vintage_mismatch")
        payload["facts"][0]["Total job losses"]=10
        with self.assertRaises(ValueError):m.parse_jobs_view(payload)

    def test_vintages_and_revisions(self):
        a,last=m.parse_view(view())
        t=totals(a)
        self.assertEqual(m.validate_anchors(t,a,last)["matches"],52)
        next_a,next_last=m.parse_view(view(2025*12+10))
        self.assertEqual(m.validate_anchors(t,next_a,next_last)["status"],"vintage_mismatch")
        changed=dict(t)
        changed["2026-10","country","01000","ALL"]=[7,0,0,0,0]
        self.assertEqual(m.validate_anchors(changed,a,last)["status"],"anchor_mismatch")
        changed["2026-01","region","02000","ALL"]=[4,0,0,0,0]
        changed["2026-11","country","01000","ALL"]=[9,0,0,0,0]
        d=m.diff_totals(t,changed,last)
        self.assertEqual((d["changed"],d["added"],d["removed"],d["earlier_than_previous_three_months"]),(2,1,0,1))
        self.assertEqual(len(d["national_regional_monthly_changes"]),3)

    def test_reviewed_snapshot_and_no_implicit_publication(self):
        lock=json.loads(m.LOCK.read_bytes())
        old=m.old_totals(m.SNAPSHOT,lock)
        self.assertEqual(len(old),lock["aggregate_keys"])
        self.assertEqual(old["2026-10","country","01000","ALL"],[1131,1339,630,867,2836])
        # Synthetic network responses: the production snapshot must never be
        # written by this test or by any branch of the monitor.
        payloads={"xlsx":b"new xlsx","zip":b"new zip"}
        def download(url,path):
            fmt=next(k for k,u in m.audit.SOURCES.items() if u==url)
            path.write_bytes(payloads[fmt])
            return len(payloads[fmt])
        fake={k:v for k,v in old.items() if k[1] in ("country","region") and k[3]=="ALL" and k[0]>="2025-11"}
        anchors={k:v[0] for k,v in fake.items()}
        jobs={k[0]:v[1:] for k,v in fake.items() if k[1]=="country"}
        with patch.object(m.audit.pilot,"download",side_effect=download),patch.object(m,"fetch_view",return_value=(anchors,lock["last_month"],"fake")),patch.object(m,"fetch_jobs_view",return_value=(jobs,lock["last_month"],"fake")),patch.object(m,"old_totals",return_value=old),patch.object(m,"read_source",return_value=({("f",):(1,2,3,4,9)},old,{"worker_component_differences":0})):
            report=m.monitor(lock,m.SNAPSHOT)
            self.assertEqual(report["status"],"aggregate_unchanged_review_required")
            self.assertFalse(report["publication_allowed"])
            self.assertTrue(all(v["changed"] for v in report["sources"].values()))

if __name__=="__main__":
    unittest.main()
