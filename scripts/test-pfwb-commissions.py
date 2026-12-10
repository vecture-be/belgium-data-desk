"""Offline checks for the PFWB source contract; synthetic labels, observed field shape."""
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("pfwb", Path(__file__).with_name("audit-pfwb-commissions.py"))
pfwb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pfwb)


def row(identifier, active="Oui", name="Synthetic commission"):
    return {"id": identifier, "name": name, "is_active": active,
            "type": [{"id": "186", "name": "Synthetic type"}]}


def payload(rows):
    return json.dumps(rows).encode()


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.active = [row(str(i)) for i in range(1, 10)]
        self.inactive = [row(str(i), "non") for i in range(10, 23)]

    def get(self, params):
        rows = self.active if params.get("isActive") == 1 else self.inactive if params.get("isActive") == 0 else self.active + self.inactive
        offset = params.get("offset", 0)
        return payload(rows[offset:offset + params.get("limit", len(rows))])

    def test_bracket_and_independent_paging(self):
        report = pfwb.audit(self.get)
        self.assertEqual(report["active_count_observed"], 9)
        self.assertEqual([p["rows"] for p in report["active_pages_size_4"]], [4, 4, 1, 0])
        self.assertEqual([p["rows"] for p in report["active_pages_size_5"]], [5, 4, 0])
        self.assertEqual(report["inactive_sample_count"], 10)
        self.assertTrue(report["inactive_filter_sample_consistent"])
        self.assertFalse(report["inactive_filter_first_page_matches_unfiltered"])
        self.assertEqual(report["inactive_source_state_labels"], ["non"])
        self.assertEqual(report["active_source_state_labels"], ["Oui"])
        self.assertFalse(report["inactive_sample_reached_empty_page"])
        self.assertEqual(report["duplicate_active_title_groups"], 1)
        self.assertEqual(report["promotion"], "not_authorized")

    def test_order_independent_content_digest(self):
        first = pfwb.parse_page(payload(self.active), True)
        second = pfwb.parse_page(payload(self.active[::-1]), True)
        self.assertEqual(pfwb.digest(first), pfwb.digest(second))
        second["pfwb:commission:1"]["name"] = "Changed"
        self.assertNotEqual(pfwb.digest(first), pfwb.digest(second))

    def test_short_page_is_not_end(self):
        def short(params):
            offset = params["offset"]
            return payload(self.active[offset:offset + 2])
        result, pages, ended = pfwb.walk(short, True, 4)
        self.assertTrue(ended)
        self.assertEqual(len(result), 9)
        self.assertEqual([p["offset"] for p in pages], [0, 2, 4, 6, 8, 9])

    def test_ignored_offset_and_limit_fail_closed(self):
        with self.assertRaisesRegex(pfwb.EvidenceError, "across pages"):
            pfwb.walk(lambda _: payload(self.active[:4]), True, 4)
        with self.assertRaisesRegex(pfwb.EvidenceError, "page limit"):
            pfwb.walk(lambda _: payload(self.active), True, 4)

    def test_changed_edition(self):
        calls = 0
        def get(params):
            nonlocal calls
            if params == {"isActive": 1}:
                calls += 1
                if calls == 2:
                    return payload(self.active[:-1])
            return self.get(params)
        with self.assertRaisesRegex(pfwb.EvidenceError, "representations disagree"):
            pfwb.audit(get)

    def test_filter_and_identity_conflicts(self):
        with self.assertRaisesRegex(pfwb.EvidenceError, "filter disagrees"):
            pfwb.parse_page(payload([row("1", "Non")]), True)
        with self.assertRaisesRegex(pfwb.EvidenceError, "within page"):
            pfwb.parse_page(payload([row("1"), row("1")]))
        self.inactive[0] = row("1", "Non")
        report = pfwb.audit(self.get)
        self.assertFalse(report["inactive_filter_sample_consistent"])
        self.assertIsNone(report["inactive_sample_count"])
        self.assertEqual(report["inactive_filter_active_id_overlap"], 1)

    def test_inactive_filter_ignored(self):
        def get(params):
            if params.get("isActive") == 0:
                params = {k: v for k, v in params.items() if k != "isActive"}
            return self.get(params)
        report = pfwb.audit(get)
        self.assertEqual(report["active_count_observed"], 9)
        self.assertFalse(report["inactive_filter_sample_consistent"])
        self.assertTrue(report["inactive_filter_first_page_matches_unfiltered"])
        self.assertEqual(report["inactive_filter_active_label_count"], 9)
        self.assertEqual(report["inactive_filter_active_id_overlap"], 9)
        self.assertIsNone(report["inactive_sample_count"])
        self.assertIsNone(report["inactive_sample_reached_empty_page"])

    def test_status_preserves_observed_spelling(self):
        inactive = pfwb.normalize(row("1", "non"), False)
        self.assertEqual(inactive["source_active"], "non")
        self.assertIs(inactive["active_label_interpreted"], False)
        self.assertIs(pfwb.normalize(row("1", "Oui"), True)["active_label_interpreted"], True)
        for invalid in [None, "", "0", " Oui ", True]:
            with self.subTest(invalid=invalid):
                with self.assertRaises(pfwb.EvidenceError):
                    pfwb.normalize(row("1", invalid))

    def test_no_guessed_identity_or_type(self):
        for invalid in [None, 1, "0", "1/2", "١", " 12", ""]:
            with self.subTest(invalid=invalid):
                with self.assertRaises(pfwb.EvidenceError):
                    pfwb.normalize(row(invalid))
        self.assertEqual(pfwb.normalize(row("001"))["native_id"], "001")
        for invalid in [None, [], [{"id": "1", "name": "x"}, {"id": "1", "name": "y"}]]:
            record = row("1")
            record["type"] = invalid
            with self.assertRaises(pfwb.EvidenceError):
                pfwb.normalize(record)

    def test_unreviewed_fields_are_not_retained(self):
        record = row("1")
        record["members"] = [{"name": "Do not retain"}]
        record["contact"] = "Do not retain"
        result = pfwb.normalize(record)
        self.assertNotIn("members", result)
        self.assertNotIn("contact", result)

    def test_invalid_payload(self):
        for raw in [b"{}", b"null", b"\xff", b'[{"id":"1","id":"2"}]',
                    b"[NaN]", b" " * (pfwb.MAX_BYTES + 1)]:
            with self.subTest(raw=raw[:30]):
                with self.assertRaises(pfwb.EvidenceError):
                    pfwb.parse_page(raw)

    def test_budget_is_explicit(self):
        records, pages, ended = pfwb.walk(self.get, True, 4, max_pages=1)
        self.assertEqual(len(records), 4)
        self.assertEqual(len(pages), 1)
        self.assertFalse(ended)


if __name__ == "__main__":
    unittest.main()
