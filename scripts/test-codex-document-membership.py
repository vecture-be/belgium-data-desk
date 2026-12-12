import importlib.util
import unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("membership",Path(__file__).with_name("audit-codex-document-membership.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class Tests(unittest.TestCase):
    def test_exact_membership(self):
        def read(path):
            if "/Artikel/" in path:
                return {"TotaalAantal":2,"ResultatenLijst":[{"Id":11,"Tekst":"EXCLUDED"},{"Id":12}]},{}
            return {"Id":int(path.rsplit("/",1)[1]),"Tekst":"EXCLUDED"},{}
        r=m.inspect([42],None,read)
        self.assertEqual(r["memberships"][0]["documentVersionIds"],[11,12])
        self.assertNotIn("EXCLUDED",str(r))
    def test_partial(self):
        with self.assertRaises(ValueError):
            m.list_rows({"TotaalAantal":2,"ResultatenLijst":[{"Id":11}]})
    def test_duplicate(self):
        with self.assertRaises(ValueError):
            m.inspect([42],None,lambda _:({"TotaalAantal":2,"ResultatenLijst":[{"Id":11},{"Id":11}]},{}))
    def test_foreign(self):
        with self.assertRaises(ValueError):
            m.inspect([42],None,lambda _:({"TotaalAantal":1,"ResultatenLijst":[{"Id":11,"WetgevingArtikelId":43}]},{}))
    def test_route(self):
        with self.assertRaises(ValueError):m.read("/api/WetgevingDocumentVersie/Artikel/42?x=1",lambda *_:None)

if __name__=="__main__":unittest.main()
