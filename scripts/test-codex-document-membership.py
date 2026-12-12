import importlib.util
import unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("membership",Path(__file__).with_name("audit-codex-document-membership.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def row(version,doc):
    return {"Id":version,"WetgevingDocumentId":doc,"StartDatum":None,"EindDatum":None,
            "StartDatumConditie":"SpecifiedDate","EindDatumConditie":"SpecifiedDate","Tekst":"EXCLUDED"}

class Tests(unittest.TestCase):
    def test_exact_membership(self):
        def read(path):
            if "/Artikel/" in path:
                return {"TotaalAantal":2,"ResultatenLijst":[row(11,11),row(12,9)]},{}
            version=int(path.rsplit("/",1)[1]);return row(version,11 if version==11 else 9),{}
        r=m.inspect([42],None,read)
        self.assertEqual(r["memberships"][0]["documentVersionIds"],[11,12])
        self.assertNotIn("EXCLUDED",str(r))
        self.assertEqual([x["state"] for x in r["claims"]],["target_corroborated"]*2)
        self.assertTrue(r["claims"][1]["documentId"].endswith(":9"))
        self.assertTrue(r["claims"][1]["documentVersionId"].endswith(":12"))
    def test_contradiction_and_missing(self):
        r=row(11,9)
        self.assertEqual(m.native_claim(42,r,{},row(11,8),{})["state"],"contradicted")
        self.assertEqual(m.native_claim(42,r,{},None,None)["state"],"unresolved")
        self.assertEqual(m.native_claim(42,r,{},row(11,9),{})["dateMembership"],"not_established")
    def test_no_relation_is_scoped(self):
        def read(path):
            if "/Artikel/" in path: return {"TotaalAantal":0,"ResultatenLijst":[]},{}
            return {"TotaalAantal":0,"ResultatenLijst":[]},{}
        r=m.inspect([42],[100],read)
        self.assertEqual(r["relationScopes"][0]["state"],"no_relations_in_supplied_list")
    def test_explicit_relation_projection(self):
        raw={"Id":11,"WetgevingDocumentId":19,"RelatieTypeId":2,"RelatieType":"Gewijzigd bij","Datum":"2024-01-01","BSDatum":"2024-01-10","BSPagina":1,"Opschrift":"EXCLUDED"}
        c=m.relation_projection(77,raw,0,{})
        self.assertEqual(c["publisherRelationLabel"],"Gewijzigd bij")
        self.assertTrue(c["targetDocumentId"].endswith(":19"))
        self.assertNotIn("EXCLUDED",str(c))
        self.assertEqual(m.corroborate_relation(c,{"Id":19},{})["state"],"target_identity_corroborated")
        self.assertEqual(m.corroborate_relation(c,{"Id":11},{})["state"],"target_contradicted")
        self.assertEqual(m.corroborate_relation(c,{"Id":19,"BSDatum":"2024-01-11"},{})["state"],"target_fields_conflict")
        self.assertFalse(c["officialGazetteVerified"])
        with self.assertRaises(ValueError): m.relation_projection(77,{**raw,"RelatieTypeId":False},0,{})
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
