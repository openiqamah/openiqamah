"""Runs every case of the conformance suite (conformance/README.md) against the library."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

import openiqamah
from openiqamah import check_feed, resolve_time

SUITE = Path(__file__).resolve().parents[2] / "conformance"
MANIFEST = json.loads((SUITE / "manifest.json").read_text("utf-8"))


def bytes_of(case: dict) -> bytes:
    raw = (SUITE / case["file"]).read_bytes()
    return raw.ljust(case["pad"], b" ") if "pad" in case else raw


def pointer(doc, path: str):
    for key in path[1:].split("/"):
        doc = doc[int(key)] if isinstance(doc, list) else doc[key]
    return doc


class Conformance(unittest.TestCase):
    def run_case(self, case: dict, data: bytes) -> None:
        result = check_feed(data, now=case.get("now"))
        rules = lambda problems: sorted({p.rule for p in problems})  # noqa: E731
        reason = result.rejected.message if result.rejected else ""
        if case["outcome"] == "reject":
            self.assertFalse(result.accepted, "should be rejected")
            self.assertEqual(result.rejected.rule, case["rule"])
            return
        self.assertTrue(result.accepted, f"rejected: {reason}")
        if case["outcome"] == "drop":
            self.assertEqual(sorted(p.path for p in result.dropped), sorted(case["drop"]))
            self.assertEqual(rules(result.warnings), [])
        elif case["outcome"] == "warn":
            self.assertEqual(result.dropped, [])
            self.assertEqual(rules(result.warnings), [case["rule"]])
        else:
            self.assertEqual((result.dropped, result.warnings), ([], []))
        doc = json.loads(data)
        for path, want in case.get("instants", {}).items():
            date = pointer(doc, "/".join(path.split("/")[:3]))["date"]
            at = resolve_time(date, pointer(doc, path), doc["masjid"]["timezone"])
            self.assertEqual(at.strftime("%Y-%m-%dT%H:%M:%SZ"), want, path)

    def test_cases(self) -> None:
        for case in MANIFEST["cases"]:
            with self.subTest(case["id"]):
                self.run_case(case, bytes_of(case))

    def test_every_01_case_reads_as_02(self) -> None:
        for case in MANIFEST["cases"]:
            if case["version"] != "0.1" or case["outcome"] == "reject":
                continue
            with self.subTest(case["id"]):
                data = bytes_of(case).replace(b'"openiqamah": "0.1"', b'"openiqamah": "0.2"')
                self.assertIn(b'"0.2"', data)
                self.run_case(case, data)

    def test_time_zone_list_is_the_suites(self) -> None:
        self.assertEqual(openiqamah.TZDB_VERSION, MANIFEST["tzdb"]["version"])


if __name__ == "__main__":
    unittest.main()
