import importlib.util
import io
import copy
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

RELEASE_SPEC=importlib.util.spec_from_file_location("release",Path(__file__).with_name("release-reviewed-pdf-table.py"))
R=importlib.util.module_from_spec(RELEASE_SPEC)
RELEASE_SPEC.loader.exec_module(R)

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

    def test_rejoin_thousands_groups_split_into_columns(self):
        # "51 232" OCR'd as two words with a gap too wide for numeric_groups,
        # a rule mark inside the grid, and a dash that must still reject its row.
        words=[]
        def word(text,right,y,cw=5):
            words.append(dict(text=text,x0=right-cw*len(text),x1=right,top=y,bottom=y+10))
        rows=[("1975","51","232","100"),("1976","55","624","109"),("1977","58","166","114"),("1978","60","426","—")]
        for i,(y,a,b,idx) in enumerate(rows):
            top=20*i
            word(y,60,top); word(a,140,top); word(b,162,top); word(idx,260,top)
            if i==1: word("|",200,top)
        t=B.OCR.aligned_tables(words)
        self.assertEqual(len(t),1)
        self.assertEqual(t[0]["digit_group_columns_joined"],1)
        self.assertEqual([r[1:] for r in t[0]["rows"]],
                         [["1975","51 232","100"],["1976","55 624","109"],["1977","58 166","114"]])

    def test_release_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            db=B.db_open(root/"review.sqlite")
            with db:
                db.execute("INSERT INTO documents(url,references_json,state,sha256) VALUES(?,?,?,?)",(URL,"[]","complete","a"*64))
            B.store_page(db,URL,{"page":1,"mode":"digital","status":"table_candidates","words":[],"tables":[{"rows":[["Year","Amount"],["1980","1 234"]],"method":"native-grid","bbox_pt":[0,0,10,10],"header_status":"unresolved"}]})
            snap=R.table_snapshot(db,URL,1,1)
            review={"checks":{k:True for k in R.REQUIRED_CHECKS},"reviewer":"synthetic fixture","review_date":"2026-01-01","attribution":"Fixture","rights_evidence":"Synthetic","review_notes":"Fixture only","dataset_id":"test","title":"Test","license_url":"https://creativecommons.org/licenses/by/4.0/","source_url":URL,"page":1,"table_no":1,"source_sha256":snap["source_sha256"],"table_sha256":snap["table_sha256"],"columns":[{"name":"year","type":"integer","unit":"year"},{"name":"amount","type":"integer","unit":"items"}],"rows":[{"source_row":1,"disposition":"exclude","reason":"header"},{"source_row":2,"disposition":"include","values":["1980","1234"],"change_reason":"thousands separator"}]}
            bad=copy.deepcopy(review);bad["checks"]["privacy_reviewed"]=False
            with self.assertRaises(ValueError): R.release(db,bad,root/"bad")
            bad=copy.deepcopy(review);bad["table_sha256"]="b"*64
            with self.assertRaises(ValueError): R.release(db,bad,root/"bad")
            bad=copy.deepcopy(review);del bad["rows"][1]["change_reason"]
            with self.assertRaises(ValueError): R.release(db,bad,root/"bad")
            result=R.release(db,review,root/"release")
            self.assertEqual(result["row_count"],1)
            self.assertIn("1980,1234",(root/"release"/"data.csv").read_text())
            self.assertEqual(db.execute("SELECT publication_allowed FROM documents").fetchone()[0],0)
            db.close()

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
