import json
import os
import tempfile
import unittest
from pathlib import Path
from justel_eli_intake import *

SEED = ORIGIN + "/eli/wet/2016/05/04/2016009236/justel"
ARCH = ORIGIN + "/cgi_loi/article.pl?arch=003&caller=eli&cn_search=2016050417&language=nl&numac_search=2016009236"
PREV = ARCH.replace("arch=003","arch=002")
MOD = ORIGIN + "/cgi_loi/article.pl?language=nl&numac_search=2007021037"
def page(content):
    return ("<html><h2>Titel</h2><p>2016009236</p><p>Dossiernummer: 2016-05-04/17</p>"+
            content+"<h2>Inhoudstafel</h2><h2>Tekst</h2><p>PRIVATE TEST TEXT</p></html>").encode()
ROOT = page(f'<p>Nummer: 2016009236</p><p>Deze tekst wijzigt de volgende tekst:</p><a href="{MOD}">2007021037</a><a href="{ARCH}">2 gearchiveerde versies</a>')
OLDER = page(f'<a href="{PREV}">Bekijk archief nr. 002</a><p>Van kracht tot 11-10-2026</p>')
LAST = page('<p>Van kracht tot 23-01-2024</p>')
def reader(url):
    raw = {SEED: ROOT, ARCH: OLDER, PREV: LAST}[url]
    return raw, {"url":url,"sha256":digest(raw)}
class Intake(unittest.TestCase):
    def test_chain(self):
        o = capture(SEED, reader)
        self.assertEqual(o["coverage"], "reported_archive_count_matched")
        self.assertEqual([p["archive_id"] for p in o["pages"]], [None,"003","002"])
        self.assertEqual(o["pages"][0]["relationships"][0]["target_numac"], "2007021037")
        self.assertEqual(o["pages"][1]["publisher_boundary_raw"], "11-10-2026")
        self.assertNotIn("PRIVATE TEST TEXT", json.dumps(o))
    def test_budget(self):
        self.assertEqual(capture(SEED, reader, 0)["coverage"], "archive_budget_exhausted")
    def test_failed(self):
        def read(url):
            if url == ARCH: raise OSError()
            return reader(url)
        o = capture(SEED, read)
        self.assertEqual(o["coverage"],"source_unavailable_or_unverified")
        self.assertEqual(len(o["pages"]),1)
    def test_wrong_identity(self):
        raw = ROOT.replace(b"2016-05-04/17", b"2017-05-04/17")
        with self.assertRaises(ValueError): header_evidence(raw,eli_identity(SEED),SEED)
    def test_title_and_number_label(self):
        missing = ROOT.replace(b"<p>Nummer: 2016009236</p>", b"")
        result = header_evidence(missing, eli_identity(SEED), SEED)
        self.assertEqual(result["number_label_state"], "not_extracted")
        conflict = ROOT.replace(b"Nummer: 2016009236", b"Nummer: 2007021037")
        with self.assertRaises(ValueError): header_evidence(conflict, eli_identity(SEED), SEED)
        wrong_title = ROOT.replace(b"<p>2016009236</p>", b"<p>2007021037</p>")
        with self.assertRaises(ValueError): header_evidence(wrong_title, eli_identity(SEED), SEED)
    def test_foreign(self):
        for u in [SEED.replace("www.ejustice","other.ejustice"), SEED+"?x=1", SEED.replace("05/04","02/30")]:
            with self.assertRaises(ValueError): eli_identity(u)
        self.assertIsNone(cgi_link(ARCH.replace("numac_search=2016009236","numac_search=2007021037"),SEED,eli_identity(SEED),"archive"))
        self.assertIsNone(cgi_link(ARCH+"&arch=002",SEED,eli_identity(SEED),"archive"))
    def test_transport(self):
        self.assertEqual(capture(SEED,lambda u:(ROOT,{"url":u,"sha256":"0"*64}))["pages"],[])
    def test_refusal_halts_batch(self):
        from urllib.error import HTTPError
        calls=[]
        def denied(url):
            calls.append(url)
            raise HTTPError(url,403,"denied",{},None)
        fr=SEED.replace("/wet/","/loi/")
        b=make_batch([SEED,fr],denied)
        self.assertEqual(calls,[SEED])
        self.assertEqual(b["observations"][0]["failure"],"http_403")
        self.assertEqual(b["observations"][1]["coverage"],"not_attempted_after_refusal")
        validate_batch(b)
    def test_reject_extra_fields(self):
        b=make_batch([SEED],reader)
        b["observations"][0]["pages"][0]["raw_html"]="unexpected"
        with self.assertRaises(ValueError): validate_batch(b)
    def test_private_replay(self):
        # The production CLI forbids retention in CI; exercise the same primitive
        # with an isolated synthetic temporary directory and restored environment.
        old = os.environ.pop("GITHUB_ACTIONS",None)
        try:
            with tempfile.TemporaryDirectory() as d:
                batch=make_batch([SEED],reader)
                eid=retain_batch(d,batch)
                self.assertEqual(retain_batch(d,batch),eid)
                self.assertEqual(replay_batch(d,eid),batch)
                p=Path(d)/(eid+".json")
                self.assertEqual(p.stat().st_mode & 0o777,0o600)
                p.write_bytes(b"{}")
                with self.assertRaises(ValueError): replay_batch(d,eid)
        finally:
            if old is not None: os.environ["GITHUB_ACTIONS"]=old
if __name__=="__main__": unittest.main()
