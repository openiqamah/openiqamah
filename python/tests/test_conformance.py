"""Runs every case of the conformance suite (conformance/README.md) against the library."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

import openiqamah
from openiqamah import check_feed, jumuah_on, resolve_time

SUITE = Path(__file__).resolve().parents[2] / "conformance"
MANIFEST = json.loads((SUITE / "manifest.json").read_text("utf-8"))
# Released versions, then the draft, which the suite reads too (README: Running a case).
VERSIONS = ["0.1", "0.2", "0.3"]


def bytes_of(case: dict) -> bytes:
    raw = (SUITE / case["file"]).read_bytes()
    return raw.ljust(case["pad"], b" ") if "pad" in case else raw


def pointer(doc, path: str):
    for key in path[1:].split("/"):
        doc = doc[int(key)] if isinstance(doc, list) else doc[key]
    return doc


class Conformance(unittest.TestCase):
    def run_case(self, case: dict, data: bytes) -> None:
        result = check_feed(data, now=case.get("now"), draft=True)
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
        for date, want in case.get("jumuah", {}).items():
            jumuah = jumuah_on(result, date)
            self.assertEqual([j["khutbah"] for j in jumuah.entries] if jumuah.status == "held" else [], want, f"Jumu'ah on {date}")

    def test_cases(self) -> None:
        for case in MANIFEST["cases"]:
            with self.subTest(case["id"]):
                self.run_case(case, bytes_of(case))

    def test_every_case_reads_the_same_as_a_later_version(self) -> None:
        # SPEC 7, except for text that 0.3 forbids (text-chars).
        for case in MANIFEST["cases"]:
            self.assertIn(case["version"], VERSIONS, case["id"])
            if case["outcome"] == "reject" or case["rule"] == "text-chars":
                continue
            declared = f'"openiqamah": "{case["version"]}"'.encode()
            for later in VERSIONS[VERSIONS.index(case["version"]) + 1:]:
                with self.subTest(case["id"], version=later):
                    self.assertIn(declared, bytes_of(case))
                    self.run_case(case, bytes_of(case).replace(declared, f'"openiqamah": "{later}"'.encode()))

    def test_time_zone_list_is_the_suites(self) -> None:
        self.assertEqual(openiqamah.TZDB_VERSION, MANIFEST["tzdb"]["version"])


if __name__ == "__main__":
    unittest.main()
