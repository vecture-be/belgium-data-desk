#!/usr/bin/env python3
"""Offline synthetic controls plus independently reviewed source expectations."""
import importlib.util
import pathlib
import unittest
import json
import sys

spec = importlib.util.spec_from_file_location("wallex", pathlib.Path(__file__).with_name("ingest-wallex-versions.py"))
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)

BASE = w.ORIGIN + "/eli/loi-decret/2016/05/04/2016009236"
FIRST = BASE + "/2016/06/03"
MIDDLE = BASE + "/2024/01/23"
LAST = BASE + "/2024/04/01"
POLICY = "<p>08 décembre 2026</p><p>Sauf mention contraire, les informations peuvent être réutilisées sans condition à des fins scientifiques ou commerciales.</p>".encode()

def html(start="23/01/2024",end="31/03/2024",numac="2016009236",extra=""):
    return f"""<html><body><p>Unrelated article text</p>
    <p>M.B. du 03/06/2016</p><p>(Numac : {numac})</p>
    <p>En vigueur du {start} au {end}</p>
    <ul><li><a href="{LAST}">Du 01/04/2024 au ...</a></li>
    <li>Du 23/01/2024 au 31/03/2024</li>
    <li><a href="{FIRST}">Du 03/06/2016 au 22/01/2024</a></li></ul>
    <h2>Informations utiles</h2><p>Modifié par :
    <a href="/sites/wallex/contents/acts/12/12748/1.html">7 avril 2019</a>
    <a href="/sites/wallex/contents/acts/98/98709/1.html">25 décembre 2023</a>
    <a href="https://example.com/unsafe">external</a></p>{extra}
    <h2>Thème(s)</h2><p>Mon compte</p></body></html>""".encode()

class Tests(unittest.TestCase):
    def test_identity(self):
        for url in (BASE.replace("https://", "http://"),BASE+"?x=1",BASE+"/2024/02/30",
                    BASE.replace("wallex.wallonie.be","example.org"), BASE+"#anchor"):
            with self.assertRaises(ValueError):
                w.identity(url)

    def test_version(self):
        row=w.parse(MIDDLE,html())
        self.assertEqual(row["numac"],"2016009236")
        self.assertEqual(row["startReported"],"2024-01-23")
        self.assertEqual(row["endInclusiveReported"],"2024-03-31")
        self.assertEqual(row["publicationDateReported"],"2016-06-03")
        self.assertEqual(len(row["navigation"]),3)
        self.assertEqual(len(row["relations"]),2)
        self.assertNotIn("Unrelated article text",str(row))
        self.assertEqual(row["legalForce"],"not_established")

    def test_legacy_parliament_link(self):
        raw=html(extra='<p>Documents du Parlement wallon, <a href="http://www.parlement-wallonie.be/pwpages?p=doc-recherche-det&amp;iddoc=116077">1078</a></p>')
        row=w.parse(MIDDLE,raw)
        refs=[r for r in row["relations"] if r["type"]=="publisher_parliament_document"]
        self.assertEqual(len(refs),1)
        self.assertEqual(refs[0]["targetUrl"],"https://www.parlement-wallonie.be/pwpages?iddoc=116077&p=doc-recherche-det")
        self.assertTrue(refs[0]["observedHref"].startswith("http://"))

    def test_wrong_version_and_id(self):
        for raw in (html(numac="2016009237"),html(start="01/04/2024",end="..."),
                    html(extra="<p>(Numac : 2016009236)</p>")):
            with self.assertRaises(ValueError):
                w.parse(MIDDLE,raw)

    def test_conflicting_navigation(self):
        with self.assertRaises(ValueError):
            w.parse(MIDDLE,html().replace(b"Du 23/01/2024 au 31/03/2024",b"Du 23/01/2024 au 30/03/2024"))

    def test_policy_gate(self):
        calls=[]
        def reader(url):
            calls.append(url)
            return b"old policy"
        with self.assertRaises(ValueError):
            w.capture([MIDDLE],reader,pause=0)
        self.assertEqual(calls,[w.POLICY])

    def test_frontier_and_dedup(self):
        pages={w.POLICY:POLICY,MIDDLE:html(),FIRST:html("03/06/2016","22/01/2024"),
               LAST:html("01/04/2024","...")}
        calls=[]
        def read(url):
            calls.append(url)
            return pages[url]
        batch=w.capture([MIDDLE],read,pause=0)
        self.assertEqual(set(calls),set(pages))
        self.assertEqual(len(calls),4)
        self.assertEqual(len(batch["records"]),3)
        self.assertEqual(batch["unresolvedVersionUrls"],[])
        self.assertEqual(batch["frontier"],[])
        self.assertFalse(batch["activationEligible"])
        d=batch.pop("digest")
        self.assertEqual(w.sha(w.canonical(batch)),d)
        limited=w.capture([MIDDLE],read,max_pages=1,pause=0)
        self.assertEqual(len(limited["frontier"]),2)
        self.assertEqual(len(limited["unresolvedVersionUrls"]),2)

    def test_refusal_stops(self):
        calls=[]
        def reader(url):
            calls.append(url)
            if url==w.POLICY: return POLICY
            if url==MIDDLE: return html()
            raise PermissionError("refused")
        batch=w.capture([MIDDLE],reader,pause=0)
        self.assertEqual(len(calls),3)
        self.assertEqual(len(batch["failures"]),1)
        self.assertEqual(len(batch["frontier"]),1)
        self.assertTrue(batch["unresolvedVersionUrls"])

def verify_actual(path):
    batch=json.loads(pathlib.Path(path).read_text())
    digest=batch.pop("digest")
    assert w.sha(w.canonical(batch))==digest
    batch["digest"]=digest
    assert not batch["failures"] and not batch["frontier"] and not batch["unresolvedVersionUrls"]
    assert batch["activationEligible"] is False
    expected={
        ("2016009236","2016-06-03"):("2016-06-03","2024-01-22"),
        ("2016009236","2024-01-23"):("2016-06-03","2024-03-31"),
        ("2016009236","2024-04-01"):("2016-06-03",None),
        ("2022207332","2023-01-08"):("2022-12-29",None),
        ("2026000912","2026-02-16"):("2026-02-06",None),
    }
    rows={(r["numac"],r["startReported"]):r for r in batch["records"]}
    assert len(rows)==len(batch["records"])
    for key, (publication,end) in expected.items():
        row=rows[key]
        assert row["publicationDateReported"]==publication
        assert row["endInclusiveReported"]==end
        assert row["citationUrl"]==row["observedUrl"]
        assert len(row["rawSha256"])==64
    decree=rows["2022207332","2023-01-08"]
    assert any(r["type"]=="publisher_parliament_document" and "iddoc=116077" in r["targetUrl"] for r in decree["relations"])
    assert any(r["type"]=="publisher_related" for r in decree["relations"])
    middle=rows["2016009236","2024-01-23"]
    assert len([r for r in middle["relations"] if r["type"]=="publisher_modified_by"])>=2
    assert all(r["targetUrl"] not in [c["url"] for c in middle["navigation"]] for r in middle["relations"])
    print("Actual reviewed controls passed:",len(expected))
    # Only whitelisted, source-scoped metadata from these reviewed controls,
    # never raw HTML or article text. Available for the integration owner.
    print("WALLEX_BATCH "+w.canonical(batch).decode())

if __name__=="__main__":
    if len(sys.argv)==3 and sys.argv[1]=="--actual":
        verify_actual(sys.argv[2])
    else:
        unittest.main()
