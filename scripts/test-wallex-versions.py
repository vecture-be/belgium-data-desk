#!/usr/bin/env python3
"""Offline synthetic controls plus independently reviewed source expectations."""
import importlib.util
import pathlib
import unittest
from unittest.mock import patch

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

if __name__=="__main__":
    unittest.main()
