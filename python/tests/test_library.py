"""Unit tests for the parser, schema validator, times and schedule helpers, beyond what the conformance suite covers."""

from __future__ import annotations

import json
import time
import tomllib
import unittest
from datetime import datetime, timezone
from pathlib import Path

import openiqamah

from openiqamah import (
    JsonError, check_feed, congregations_on, decode_utf8, is_real_date, jumuah_on, minutes, next_congregation,
    oldest_version, parse_ijson, plain_text, resolve_time,
)
from openiqamah._schema import Schema


def iso(at: datetime) -> str:
    return at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def feed(**extra: object) -> str:
    doc: dict[str, object] = {
        "openiqamah": "0.2",
        "masjid": {"name": "Example Masjid", "timezone": "America/New_York"},
        "updatedAt": "2026-12-07T15:00:00Z",
        "days": [
            {"date": "2026-12-10", "fajr": {"iqamah": "06:15"},
             "dhuhr": {"iqamah": "12:30", "additional": [{"iqamah": "13:30", "location": "Hall"}]}, "isha": {"iqamah": "24:10"}},
            {"date": "2026-12-11", "fajr": {"iqamah": "06:15"}, "dhuhr": {"iqamah": None}},
        ],
        "jumuah": [{"khutbah": "12:30", "iqamah": "13:00"}, {"date": "2026-12-25", "khutbah": None, "note": "Convention"}],
        "special": [{"date": "2026-12-10", "name": "Qiyam", "times": ["26:00"]}],
    }
    doc.update(extra)
    return json.dumps({k: v for k, v in doc.items() if v is not None})


class Json(unittest.TestCase):
    def test_reads_json(self) -> None:
        for text in ['{}', '[]', '0', '-1.5e3', '"a\\u00e9\\ud83d\\ude00\\n"', '{"a":[1,{"b":null}],"c":true}', ' \t\n{ "x" : false } ']:
            self.assertEqual(parse_ijson(text), json.loads(text), text)

    def test_refuses_what_ijson_and_json_forbid(self) -> None:
        for text in ['{"a":1,"a":2}', '{"a":{"b":1,"b":1}}', '"\\ud800"', '"\\udc00"', '"\\ud800\\u0041"', '1e400',
                     '{"a":1,}', '[1,]', "{'a':1}", '{"a":1} x', '"\u0001"', '01', 'NaN', 'Infinity', '"\\x"', '',
                     '[' * 200 + ']' * 200, '1' + '0' * 400]:
            with self.assertRaises(JsonError, msg=text) as e:
                parse_ijson(text)
            self.assertEqual(e.exception.rule, "json-ijson")

    def test_decode_utf8(self) -> None:
        self.assertEqual(decode_utf8(b"{}"), "{}")
        for data in [b"\xef\xbb\xbf{}", b'"\xff"', b'"\xed\xa0\x80"', b"\xc0\xaf"]:
            with self.assertRaises(JsonError) as e:
                decode_utf8(data)
            self.assertEqual(e.exception.rule, "json-utf8")


class SchemaSubset(unittest.TestCase):
    def test_patterns_match_the_whole_string(self) -> None:
        schema = Schema({"type": "string", "pattern": "^[0-9]{2}:[0-9]{2}$"})
        self.assertTrue(schema.is_valid("06:15"))
        self.assertFalse(schema.is_valid("06:15\n"))  # Python's $ alone would match before the newline
        self.assertFalse(schema.is_valid("٠٦:١٥"))  # \d and [0-9] are ASCII only, as in JavaScript

    def test_booleans_are_not_numbers(self) -> None:
        self.assertFalse(Schema({"type": "integer"}).is_valid(True))
        self.assertFalse(Schema({"const": 1}).is_valid(True))
        self.assertFalse(Schema({"enum": [0]}).is_valid(False))
        self.assertTrue(Schema({"type": "number"}).is_valid(1))

    def test_unknown_keywords_are_refused(self) -> None:
        # A keyword this validator doesn't know would otherwise be ignored silently, and accept too much.
        for schema in [{"format": "date"}, {"properties": {"a": {"uniqueItems": True}}}, {"$ref": "https://example.org/s"}]:
            with self.assertRaises(ValueError, msg=json.dumps(schema)):
                Schema(schema)

    def test_length_counts_code_points(self) -> None:
        schema = Schema({"type": "string", "maxLength": 1})
        self.assertTrue(schema.is_valid("\U0001F600"))  # one code point, two UTF-16 units


class Times(unittest.TestCase):
    def test_dates_and_minutes(self) -> None:
        self.assertTrue(is_real_date("2028-02-29"))
        self.assertTrue(is_real_date("0000-02-29"))
        for d in ["2026-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-1-1", "2026-01-01\n"]:
            self.assertFalse(is_real_date(d), d)
        self.assertEqual(minutes("24:15"), 1455)
        with self.assertRaises(ValueError):
            minutes("06:15\n")

    def test_the_local_time_rule_in_unusual_time_zones(self) -> None:
        cases = [
            # Southern hemisphere: Sydney's clocks go forward on 2026-10-04 at 02:00.
            ("2026-10-04", "02:30", "Australia/Sydney", "2026-10-03T16:30:00Z"),
            # Lord Howe Island moves its clocks by 30 minutes.
            ("2026-10-04", "02:15", "Australia/Lord_Howe", "2026-10-03T15:45:00Z"),
            # No daylight saving time, and an offset that is not whole hours.
            ("2026-06-21", "24:15", "Asia/Kolkata", "2026-06-21T18:45:00Z"),
            # Samoa skipped 2011-12-30 altogether: every time that day is 24 hours later.
            ("2011-12-30", "12:00", "Pacific/Apia", "2011-12-30T22:00:00Z"),
            # Back in New York: the first 01:30 of 2026-11-01.
            ("2026-10-31", "25:30", "America/New_York", "2026-11-01T05:30:00Z"),
            # A gap: 02:30 on 2026-03-08 doesn't exist in New York, and moves later by the gap.
            ("2026-03-08", "02:30", "America/New_York", "2026-03-08T07:30:00Z"),
        ]
        for date, time, zone, want in cases:
            self.assertEqual(iso(resolve_time(date, time, zone)), want, f"{date} {time} {zone}")


class Schedule(unittest.TestCase):
    def test_congregations_on_a_date_in_order(self) -> None:
        result = check_feed(feed())
        found = [f"{o.name}{'+' if o.main is False else ''} {o.time} {iso(o.at)}" for o in congregations_on(result, "2026-12-10")]
        self.assertEqual(found, [
            "fajr 06:15 2026-12-10T11:15:00Z",
            "dhuhr 12:30 2026-12-10T17:30:00Z",
            "dhuhr+ 13:30 2026-12-10T18:30:00Z",
            "isha 24:10 2026-12-11T05:10:00Z",
            "Qiyam 26:00 2026-12-11T07:00:00Z",
        ])
        self.assertEqual(congregations_on(result, "2026-12-12"), [], "no days entry: no daily prayers (no-extrapolation)")

    def test_jumuah_on(self) -> None:
        result = check_feed(feed())
        self.assertEqual(jumuah_on(result, "2026-12-11").status, "held")
        cancelled = jumuah_on(result, "2026-12-25")
        self.assertEqual((cancelled.status, cancelled.note), ("cancelled", "Convention"))
        self.assertEqual(jumuah_on(result, "2026-12-10").status, "not-friday")
        both = check_feed(feed(jumuah=[{"khutbah": "12:30"}, {"date": "2026-12-25", "khutbah": None},
                                       {"date": "2026-12-25", "khutbah": "13:00"}]))
        self.assertEqual(jumuah_on(both, "2026-12-25").status, "unknown")
        self.assertEqual(jumuah_on(both, "2026-12-18").status, "held")
        self.assertEqual(congregations_on(both, "2026-12-25"), [])

    def test_next_congregation_finds_a_late_isha_from_the_day_before(self) -> None:
        result = check_feed(feed())
        upcoming = next_congregation(result, datetime(2026, 12, 11, 5, 0, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual(f"{upcoming.name} {upcoming.date} {upcoming.time}", "isha 2026-12-10 24:10")
        self.assertIsNone(next_congregation(result, datetime(2027, 1, 1, tzinfo=timezone.utc)))

    def test_next_congregation_regular_jumuah_cancelled_friday_and_a_far_date(self) -> None:
        result = check_feed(feed(days=[{"date": "2026-12-10", "fajr": {"iqamah": "06:15"}}]))
        # After the last day, Fridays up to the feed's last date have the regular Jumu'ah, except the cancelled one.
        upcoming = next_congregation(result, datetime(2026, 12, 17, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.kind, upcoming.date, upcoming.time), ("jumuah", "2026-12-18", "12:30"))
        self.assertIsNone(next_congregation(result, datetime(2026, 12, 19, tzinfo=timezone.utc)))
        # A special prayer thousands of years ahead is found without walking every date to it.
        far = check_feed(feed(jumuah=None, days=[{"date": "2026-12-10", "fajr": {"iqamah": "06:15"}}],
                              special=[{"date": "9999-12-31", "name": "Far", "times": ["10:00"]}]))
        started = time.monotonic()
        upcoming = next_congregation(far, datetime(2026, 12, 19, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.kind, upcoming.date), ("special", "9999-12-31"))
        self.assertLess(time.monotonic() - started, 1)

    def test_oldest_version(self) -> None:
        plain = feed(jumuah=None, special=None, days=[{"date": "2026-12-10", "fajr": {"iqamah": "06:15"}}])
        self.assertEqual(oldest_version(plain), "0.1")
        self.assertEqual(oldest_version(feed()), "0.2")
        self.assertIsNone(oldest_version('{"a":1,"a":2}'))

    def test_the_cleaned_feed_leaves_out_dropped_items(self) -> None:
        text = feed(days=[{"date": "2026-12-10", "fajr": {"adhan": "05:50", "iqamah": "05:30"},
                           "dhuhr": {"adhan": "11:51", "iqamah": "12:30", "additional": [{"iqamah": "11:00"}]}}])
        result = check_feed(text)
        assert result.feed is not None
        self.assertNotIn("fajr", result.feed["days"][0])
        self.assertNotIn("additional", result.feed["days"][0]["dhuhr"])
        self.assertEqual([p.path for p in result.dropped], ["/days/0/fajr", "/days/0/dhuhr/additional/0"])

    def test_rejections_before_the_schema(self) -> None:
        self.assertEqual(check_feed("﻿" + feed()).rejected.rule, "json-utf8")  # type: ignore[union-attr]
        self.assertEqual(check_feed(feed() + " " * 1_048_576).rejected.rule, "size-limit")  # type: ignore[union-attr]
        self.assertEqual(check_feed("[]").rejected.rule, "schema-valid")  # type: ignore[union-attr]
        self.assertEqual(check_feed("null").rejected.rule, "schema-valid")  # type: ignore[union-attr]

    def test_plain_text(self) -> None:
        self.assertEqual(plain_text("Eid prayer:\r\n7:00\tand 8:30"), "Eid prayer: 7:00 and 8:30")
        self.assertEqual(plain_text("Masjid \u202eRoon-la\u202c"), "Masjid Roon-la")
        self.assertEqual(plain_text("a\u2028b\u0085c\u0000d\u2066e\u2069"), "a b cde")
        # Direction marks and joiners stay: Arabic and Urdu text needs them.
        kept = "\u0645\u0633\u062c\u062f\u200f \u061c12:30\u200e \u0646\u0645\u0627\u0632\u200c"
        self.assertEqual(plain_text(kept), kept)

    def test_text_a_02_feed_allows_is_warned_about_and_cleaned(self) -> None:
        doc = json.loads(feed())
        doc["masjid"]["name"] = "Masjid \u202eX"
        doc["x-sign"] = "a\nb"
        result = check_feed(json.dumps(doc))
        assert result.feed is not None
        self.assertEqual([(p.rule, p.path) for p in result.warnings], [("text-chars", "/masjid/name")])
        self.assertEqual(result.feed["masjid"]["name"], "Masjid X")
        self.assertEqual(result.feed["x-sign"], "a\nb")

    def test_a_text_warning_names_the_item_in_the_document_also_after_a_drop(self) -> None:
        doc = json.loads(feed())
        doc["days"][0]["fajr"] = {"adhan": "06:00", "iqamah": "06:15", "additional": [
            {"iqamah": "05:00", "note": "gone\u202e"}, {"iqamah": "07:00", "note": "Hall \u202eB"}]}
        doc["jumuah"] = [{"date": "2026-12-10", "khutbah": "13:00", "note": "Thursday\u202e"},
                         {"date": "2026-12-11", "khutbah": "13:00", "note": "Bring \u202ea mat"}]
        result = check_feed(json.dumps(doc))
        assert result.feed is not None
        self.assertEqual([p.path for p in result.dropped], ["/days/0/fajr/additional/0", "/jumuah/0"])
        # The paths are the document's, and a dropped item gets no warning: it is not checked further (SPEC 4.3).
        self.assertEqual([p.path for p in result.warnings if p.rule == "text-chars"],
                         ["/days/0/fajr/additional/1/note", "/jumuah/1/note"])
        self.assertEqual(result.feed["days"][0]["fajr"]["additional"][0]["note"], "Hall B")
        self.assertEqual(result.feed["jumuah"][0]["note"], "Bring a mat")

    def test_a_message_never_carries_characters_that_hide_or_reorder_text(self) -> None:
        version = "0.2\u202e1.0 \u009b31m\u2028\U0001f54c"
        result = check_feed(json.dumps({**json.loads(feed()), "openiqamah": version}))
        self.assertEqual(result.version, version)
        assert result.rejected is not None
        self.assertEqual(result.rejected.message, r'No schema for version "0.2\u202e1.0 \u009b31m\u2028\ud83d\udd4c".')
        missing = json.loads(feed())
        del missing["openiqamah"]
        self.assertEqual(check_feed(json.dumps(missing)).rejected.message, "No schema for version null.")  # type: ignore[union-attr]

    def test_the_draft_is_read_only_when_asked_for(self) -> None:
        draft = json.dumps({**json.loads(feed()), "openiqamah": "0.3"})
        self.assertIn("draft", check_feed(draft).rejected.message)  # type: ignore[union-attr]
        self.assertTrue(check_feed(draft, draft=True).accepted)
        self.assertEqual(oldest_version(draft), "0.2")  # never the draft

    def test_now_must_have_an_offset(self) -> None:
        with self.assertRaises(ValueError):
            check_feed(feed(), now=datetime(2026, 12, 10))
        self.assertTrue(check_feed(feed(), now="2026-12-10T12:00:00+03:00").accepted)


PYTHON = Path(__file__).resolve().parents[1]
REPO = PYTHON.parent


@unittest.skipUnless((REPO / "SPEC.md").exists(), "needs the repository the package is built from")
class Package(unittest.TestCase):
    def test_data_files_are_copies_of_their_sources(self) -> None:
        data = PYTHON / "src" / "openiqamah" / "data"
        # A draft schema moves to site/schema/ when it is released.
        released = lambda v: REPO / "site" / "schema" / f"{v}.json"  # noqa: E731
        sources = {
            data / "schema-0.1.json": released("0.1"),
            data / "schema-0.2.json": released("0.2"),
            data / "schema-0.3.json": released("0.3") if released("0.3").exists() else REPO / "site" / "draft" / "0.3.json",
            data / "timezones.txt": REPO / "conformance" / "timezones.txt",
            PYTHON / "LICENSE": REPO / "LICENSE",
        }
        for copy, source in sources.items():
            self.assertEqual(copy.read_bytes(), source.read_bytes(), f"copy {source.relative_to(REPO)} to {copy.relative_to(REPO)}")

    def test_version(self) -> None:
        with open(PYTHON / "pyproject.toml", "rb") as f:
            self.assertEqual(tomllib.load(f)["project"]["version"], openiqamah.__version__)


if __name__ == "__main__":
    unittest.main()
