"""Focused parser regressions, synthetic XML shaped from the observed schema."""
from chamber_dossier import dossier_evidence

RAW = b"""<DOSSIER><SDOCNAME>56K1580</SDOCNAME><ID>036382</ID>
<BICAM><MAINDOC><BICAM_SDOCNAME>56K1580</BICAM_SDOCNAME>
<DEPOTDAT>20260526</DEPOTDAT><CONSID>20260604</CONSID><DISTRIBUTION_DATE>20260230</DISTRIBUTION_DATE>
<VOTE><VOTE_DATE/><VOTE_TYPE><VOTE_TYPE_KOD>00</VOTE_TYPE_KOD><VOTE_TYPE_NL>IN BESPREKING</VOTE_TYPE_NL></VOTE_TYPE></VOTE>
</MAINDOC></BICAM><PUBLIC><MONITEUR><MONITEUR_DATE/><LAWDAT/></MONITEUR></PUBLIC></DOSSIER>"""
dossier = dossier_evidence(RAW, "56K1580")
assert dossier["nativeId"] == "036382"
document = dossier["mainDocuments"][0]
assert document["dates"]["DEPOTDAT"]["date"] == "2026-05-26"
assert document["dates"]["DISTRIBUTION_DATE"] == {"raw": "20260230", "date": None, "state": "uninterpreted"}
assert document["dates"]["VOTE_DATE"]["state"] == "not_declared"
assert document["voteType"]["nl"] == "IN BESPREKING"
assert dossier["publicationEvidence"]["lawDate"]["state"] == "not_declared"
assert dossier["legalForce"] == "not_established"
for raw in (RAW.replace(b"56K1580", b"56K9999"), RAW.replace(b"<ID>", b"<ID>1</ID><ID>"), b"<!DOCTYPE DOSSIER>" + RAW):
    try:
        dossier_evidence(raw, "56K1580")
    except ValueError:
        pass
    else:
        raise AssertionError("unusable evidence accepted")
print("Chamber dossier evidence: identity, date and status assertions passed")
