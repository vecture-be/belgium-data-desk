import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
import pdfplumber

SPEC=importlib.util.spec_from_file_location("batch",Path(__file__).with_name("pdf-archive-batch.py"))
B=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(B)

URL="https://doc.statbel.fgov.be/publications/S740.A3/demo.pdf"
REF={"provider":"Statbel","licenceHint":"explicit-open-hint","licenceConflict":False}

class ArchiveTest(unittest.TestCase):
    def test_scope_and_shards(self):
        def c(url,ref=REF): return {"url":url,"references":[ref],"priority":65}
        good=c(URL)
        self.assertTrue(B.eligible(good))
        for bad in [URL+"?x=1",URL.replace("https","http"),URL.replace(".fgov.be",".fgov.be.evil.org"),
                    URL.replace("/publications/","/publications/../"),URL.replace("demo","%2f"),
                    URL.replace("doc.statbel","user@doc.statbel")]:
            self.assertFalse(B.eligible(c(bad)))
        self.assertFalse(B.eligible(c(URL,dict(REF,licenceConflict=True))))
        audit={"candidates":[c(URL.replace("demo",f"demo{i}")) for i in range(20)]}
        shards=[B.select(audit,"archive",i,3,0) for i in range(3)]
        self.assertEqual(len({x["url"] for s in shards for x in s}),20)
        self.assertEqual(sum(map(len,shards)),20)
        self.assertIn(11,B.page_selection(200,4,[11]))
        self.assertEqual(len(B.page_selection(200,4,[11])),4)

    def test_alignment_and_reject_ambiguous_values(self):
        words=[]
        for i in range(4):
            for j,text in enumerate(["Region",str(1980+i),str(100+i),str(200+i)]):
                right=100+j*100
                words.append(dict(text=text,x0=right-25,x1=right,top=20*i,bottom=20*i+10))
        t=B.OCR.aligned_tables(words)
        self.assertEqual(t[0]["rows"][2],["Region","1982","102","202"])
        self.assertIsNone(B.integer_hint("1.234"))
        self.assertIsNone(B.integer_hint("1 234"))
        self.assertEqual(B.integer_hint("-42"),-42)

    def test_real_scanned_pdf(self):
        # A raster-only PDF with known numbers, no text layer.
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            im=Image.new("RGB",(1200,650),"white")
            d=ImageDraw.Draw(im)
            font=ImageFont.truetype("DejaVuSans.ttf",36)
            for i in range(5):
                for j,s in enumerate([str(1980+i),str(100+i),str(200+i),str(300+i)]):
                    d.text((100+j*260,100+i*85),s,fill="black",font=font)
            c=canvas.Canvas(str(root/"scan.pdf"),pagesize=(600,325))
            c.drawImage(ImageReader(im),0,0,width=600,height=325)
            c.showPage()
            c.save()
            with pdfplumber.open(root/"scan.pdf") as pdf:
                self.assertEqual(len(pdf.pages[0].chars),0)
                p=B.OCR.extract_page(pdf.pages[0])
            self.assertEqual(p["mode"],"ocr")
            self.assertTrue(p["tables"])
            expected=[[None,str(1980+i),str(100+i),str(200+i),str(300+i)] for i in range(5)]
            self.assertEqual(p["tables"][0]["rows"],expected)
            db=B.db_open(root/"review.sqlite")
            with db:
                db.execute("INSERT INTO documents(url,references_json,state) VALUES(?,?,'sampled')",(URL,"[]"))
            B.store_page(db,URL,p)
            self.assertEqual(db.execute("SELECT count(*) FROM cells").fetchone()[0],25)
            self.assertEqual(db.execute("SELECT integer_hint FROM candidate_cells WHERE row_no=3 AND col_no=2").fetchone()[0],1982)
            self.assertEqual(db.execute("SELECT max(publication_allowed) FROM table_inventory").fetchone()[0],0)
            db.close()

if __name__=="__main__":unittest.main()
