"""Unit tests for the parser, schema validator, times and schedule helpers, beyond what the conformance suite covers."""

from __future__ import annotations

import json
import time
import tomllib
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import openiqamah

from openiqamah import (
    JsonError, add_days, check_feed, congregations_on, date_in, decode_utf8, is_real_date, jumuah_on, minutes,
    next_congregation, oldest_version, parse_ijson, plain_text, resolve_time,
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
        days = [{"date": "2026-12-10", "fajr": {"iqamah": "06:15"}}, {"date": "2026-12-31", "fajr": {"iqamah": "06:15"}}]
        both = check_feed(feed(days=days, jumuah=[{"khutbah": "12:30"}, {"date": "2026-12-25", "khutbah": None},
                                                  {"date": "2026-12-25", "khutbah": "13:00"}]))
        self.assertEqual(jumuah_on(both, "2026-12-25").status, "unknown")
        self.assertEqual(jumuah_on(both, "2026-12-18").status, "held")
        self.assertEqual(congregations_on(both, "2026-12-25"), [])

    def test_the_regular_jumuah_applies_from_the_first_date_in_days_to_the_last(self) -> None:
        result = check_feed(feed(jumuah=[{"khutbah": "12:30"}, {"date": "2027-06-04", "khutbah": "13:00"}]))
        self.assertEqual(jumuah_on(result, "2026-12-11").status, "held")
        # The feed's days end on 2026-12-11: it says nothing about later Fridays (SPEC 3.6), nor about earlier ones.
        self.assertEqual(jumuah_on(result, "2026-12-18").status, "unknown")
        self.assertEqual(jumuah_on(result, "2026-12-04").status, "unknown")
        self.assertEqual(congregations_on(result, "2027-05-28"), [])
        # A dated entry applies wherever it falls.
        self.assertEqual([f"{o.name} {o.time}" for o in congregations_on(result, "2027-06-04")], ["jumuah 13:00"])
        # next_congregation and congregations_on agree: after the last day, only the dated entry is left.
        upcoming = next_congregation(result, datetime(2026, 12, 12, 12, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.kind, upcoming.date), ("jumuah", "2027-06-04"))

    def test_next_congregation_finds_a_late_isha_from_the_day_before(self) -> None:
        result = check_feed(feed())
        upcoming = next_congregation(result, datetime(2026, 12, 11, 5, 0, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual(f"{upcoming.name} {upcoming.date} {upcoming.time}", "isha 2026-12-10 24:10")
        self.assertIsNone(next_congregation(result, datetime(2027, 1, 1, tzinfo=timezone.utc)))

    def test_next_congregation_regular_jumuah_cancelled_friday_and_a_far_date(self) -> None:
        days = [{"date": "2026-12-10", "fajr": {"iqamah": "06:15"}}, {"date": "2026-12-31", "fajr": {"iqamah": "06:15"}}]
        result = check_feed(feed(days=days))
        # Between two days of the feed, each Friday has the regular Jumu'ah, except the cancelled one.
        upcoming = next_congregation(result, datetime(2026, 12, 17, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.kind, upcoming.date, upcoming.time), ("jumuah", "2026-12-18", "12:30"))
        upcoming = next_congregation(result, datetime(2026, 12, 19, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.kind, upcoming.date), ("prayer", "2026-12-31"))
        self.assertIsNone(next_congregation(result, datetime(2027, 1, 1, tzinfo=timezone.utc)))
        # A special prayer thousands of years ahead is found without walking every date to it.
        far = check_feed(feed(jumuah=None, days=[{"date": "2026-12-10", "fajr": {"iqamah": "06:15"}}],
                              special=[{"date": "9999-12-30", "name": "Far", "times": ["10:00"]}]))
        started = time.monotonic()
        upcoming = next_congregation(far, datetime(2026, 12, 19, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.kind, upcoming.date), ("special", "9999-12-30"))
        self.assertLess(time.monotonic() - started, 1)
        # Nor does a regular Jumu'ah make it walk every Friday of eight thousand years.
        wide = check_feed(feed(days=[{"date": "2026-12-10"}, {"date": "9999-12-31", "fajr": {"iqamah": "06:15"}}],
                               jumuah=[{"khutbah": "12:30"}], special=None))
        started = time.monotonic()
        upcoming = next_congregation(wide, datetime(2026, 12, 19, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.kind, upcoming.date), ("jumuah", "2026-12-25"))
        self.assertLess(time.monotonic() - started, 1)

    def test_next_congregation_an_early_congregation_of_the_next_date_comes_first(self) -> None:
        # Qiyam at 27:45 on the 20th is 03:45 on the 21st; Fajr on the 21st is at 03:15.
        result = check_feed(feed(
            masjid={"name": "M", "timezone": "Europe/London"},
            days=[{"date": "2026-06-20", "isha": {"iqamah": "22:45"}}, {"date": "2026-06-21", "fajr": {"iqamah": "03:15"}}],
            jumuah=None, special=[{"date": "2026-06-20", "name": "Qiyam", "times": ["27:45"]}]))
        upcoming = next_congregation(result, datetime(2026, 6, 20, 22, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.name, upcoming.date, upcoming.time), ("fajr", "2026-06-21", "03:15"))
        upcoming = next_congregation(result, datetime(2026, 6, 21, 2, 20, tzinfo=timezone.utc))
        assert upcoming is not None
        self.assertEqual((upcoming.name, upcoming.date, upcoming.time), ("Qiyam", "2026-06-20", "27:45"))

    def test_dates_at_the_ends_of_the_calendar(self) -> None:
        self.assertEqual(add_days("9999-12-30", 1), "9999-12-31")
        self.assertEqual(add_days("0000-01-02", -1), "0000-01-01")
        # A date has four digits of year: "10000-01-01" could not be read back, and compares before "9999-12-31".
        for date, days in [("9999-12-31", 1), ("0000-01-01", -1)]:
            with self.assertRaises(ValueError):
                add_days(date, days)
        with self.assertRaises(ValueError):
            date_in("Pacific/Kiritimati", datetime(9999, 12, 31, 12, tzinfo=timezone.utc))
        # A datetime holds the years 0001 to 9999: an instant outside them is a ValueError, never another exception.
        for date, at, zone in [("0000-03-01", "12:00", "UTC"), ("9999-12-31", "24:10", "UTC"),
                               ("9999-12-31", "20:00", "America/New_York"), ("0001-01-01", "00:30", "Asia/Tokyo")]:
            with self.assertRaises(ValueError, msg=f"{date} {at} {zone}"):
                resolve_time(date, at, zone)
        # A feed with such times is still read: the congregations that have no instant are left out.
        for zone, day in [("UTC", {"date": "9999-12-31", "fajr": {"iqamah": "05:00"}, "isha": {"iqamah": "24:10"}}),
                          ("America/New_York", {"date": "9999-12-31", "fajr": {"iqamah": "05:00"}, "isha": {"iqamah": "20:00"}}),
                          ("UTC", {"date": "0000-01-01", "fajr": {"iqamah": "05:00"}})]:
            last = check_feed(feed(masjid={"name": "M", "timezone": zone}, days=[day], jumuah=None, special=None))
            self.assertTrue(last.accepted)
            found = [o.name for o in congregations_on(last, day["date"])]
            self.assertEqual(found, ["fajr"] if day["date"] == "9999-12-31" else [])
            upcoming = next_congregation(last, datetime(2026, 12, 20, tzinfo=timezone.utc))
            self.assertEqual(upcoming.name if upcoming else None, "fajr" if day["date"] == "9999-12-31" else None)
        # A check near the end of the calendar counts days, and gives the warning it would give in any other year.
        ending = check_feed(feed(days=[{"date": "9999-12-28"}], jumuah=None, special=None), now="9999-12-25T12:00:00Z")
        self.assertEqual([w.rule for w in ending.warnings], ["days-coverage"])
        # "Today" past the last date a feed can have is not a time this library can check against.
        with self.assertRaises(ValueError):
            check_feed(feed(masjid={"name": "M", "timezone": "Pacific/Kiritimati"}), now="9999-12-31T12:00:00Z")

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

    def test_now_is_an_aware_datetime_or_rfc_3339_text_and_nothing_looser(self) -> None:
        for now in ["2026-12-10T12:00:00Z", "2026-12-10T12:00:00.123+05:30", "2026-12-10t12:00:00z",
                    datetime(2026, 12, 10, 12, tzinfo=timezone.utc)]:
            self.assertTrue(check_feed(feed(), now=now).accepted, str(now))
        # datetime.fromisoformat would read all but the first and the last of these.
        for now in ["December 10, 2026", "2026-12-10T12:00:00", "2026-12-10", "2026-02-30T12:00:00Z", "2026-12-10T24:00:00Z",
                    "2026-12-10T12:00:00+24:00", "20261210T120000Z", "2026-W50-4T12:00:00+00:00", "2026-12-10T12Z",
                    "2026-12-10T12:00:00+00", "0000-01-01T00:00:00Z", "", datetime(2026, 12, 10)]:
            with self.assertRaises(ValueError, msg=str(now)):
                check_feed(feed(), now=now)
        with self.assertRaises(ValueError):
            check_feed("not a feed", now="yesterday")  # also for a document that is rejected

    def test_the_feed_has_not_ended_while_a_time_of_its_last_day_is_still_to_come(self) -> None:
        # The last day is the 11th in New York, with Isha at 24:10: at 00:05 on the 12th that is five minutes away.
        late = feed(days=[{"date": "2026-12-11", "isha": {"iqamah": "23:30", "additional": [{"iqamah": "24:10"}]}}],
                    jumuah=None, special=None)
        for now, rule in [("2026-12-12T05:05:00Z", "days-coverage"), ("2026-12-12T05:15:00Z", "feed-ended"),
                          ("2026-12-13T05:05:00Z", "feed-ended")]:
            self.assertEqual([w.rule for w in check_feed(late, now=now).warnings], [rule], now)

    def test_the_document_is_bytes_or_a_string(self) -> None:
        big = ('{"x-pad":"' + "a" * 1_048_576 + '"}').encode()
        for document in [big, bytearray(big), memoryview(big)]:
            self.assertEqual(check_feed(document).rejected.rule, "size-limit", type(document).__name__)  # type: ignore[union-attr]
        small = feed().encode()
        self.assertTrue(check_feed(bytearray(small)).accepted)
        self.assertEqual(oldest_version(memoryview(small)), "0.2")
        for document in [None, 7, {}, [1]]:
            with self.assertRaises(TypeError):
                check_feed(document)  # type: ignore[arg-type]

    def test_a_message_quotes_the_document_in_ascii_and_only_a_little_of_it(self) -> None:
        name = "\u202e" * 3 + "n" * 500_000
        twice = check_feed('{"%s":1,"%s":2}' % (name, name))
        assert twice.rejected is not None
        self.assertEqual(twice.rejected.rule, "json-ijson")
        self.assertLess(len(twice.rejected.message), 200)
        self.assertRegex(twice.rejected.message, r"\A[\x20-\x7e]+\Z")
        version = check_feed(feed(openiqamah="v" * 500_000))
        self.assertLess(len(version.rejected.message), 200)  # type: ignore[union-attr]

    def test_schema_errors_name_the_field_and_come_in_the_order_of_their_paths(self) -> None:
        day = {"date": "2026-12-10", "fajr": {"iqama": "06:15", "iqamah": "06:15"}, "a/b": 1}
        result = check_feed(feed(days=[day], calculation={"method": 7}))
        self.assertEqual([e.path for e in result.schema_errors], ["/calculation/method", "/days/0/a~1b", "/days/0/fajr/iqama"])
        assert result.rejected is not None
        self.assertEqual(result.rejected.path, "/calculation/method")

    def test_a_document_with_very_many_problems_is_checked_in_linear_time(self) -> None:
        invalid = feed(special=[{"d": 1}] * 60_000)
        started = time.monotonic()
        self.assertGreater(len(check_feed(invalid).schema_errors), 60_000)
        self.assertLess(time.monotonic() - started, 5, "schema errors")
        # Dropped items with text warnings inside them: 2000 of one, 10,000 of the other.
        prayer = {"adhan": "10:00", "iqamah": "09:00", "additional": [{"iqamah": "09:30", "note": "a\u202eb"}] * 5}
        days = [{"date": add_days("2026-01-01", i), **{name: prayer for name in ("fajr", "dhuhr", "asr", "maghrib", "isha")}}
                for i in range(400)]
        started = time.monotonic()
        result = check_feed(feed(days=days, jumuah=None, special=None))
        self.assertEqual(len(result.dropped), 2000)
        self.assertEqual(result.warnings, [])
        self.assertLess(time.monotonic() - started, 3, "dropped items")

    def test_a_number_with_more_digits_than_a_double_holds_is_the_nearest_double(self) -> None:
        doc = json.loads(feed())
        text = json.dumps(doc)[:-1] + ',"x-n":12345678901234567890,"x-m":9007199254740993,"x-k":9007199254740992,"x-j":-7}'
        result = check_feed(text)
        assert result.feed is not None
        # As JavaScript and most other languages read them (SPEC 3.1).
        self.assertEqual((result.feed["x-n"], result.feed["x-m"]), (12345678901234567000.0, 9007199254740992.0))
        self.assertEqual((result.feed["x-k"], result.feed["x-j"]), (9007199254740992, -7))
        self.assertIsInstance(result.feed["x-j"], int)

    def test_json_is_read_the_same_without_the_c_scanner(self) -> None:
        # What the json module uses where its C accelerator is missing, as on PyPy. It takes any Unicode digit for a
        # digit, and reads the four characters after \u with int(), which allows signs, spaces and underscores.
        bad = ["1\u0660", "4\u0660.\u0665", "1e\u0661", "-\u0660", '"\\u+041"', '"\\u 041"', '"\\u0_41"',
               '"\\uD83D\\u+E00"', '{"a":"\\\\\\u+041"}']
        good = {'"\\u0041"': "A", '"\\\\u+041"': "\\u+041", '"\\ud83d\\ude00"': "\U0001f600", "10": 10, "-1.5e3": -1500.0}
        with mock.patch.object(json.scanner, "make_scanner", json.scanner.py_make_scanner), \
                mock.patch.object(json.decoder, "scanstring", json.decoder.py_scanstring):
            for text in bad:
                with self.assertRaises(JsonError, msg=ascii(text)):
                    parse_ijson(text)
            for text, value in good.items():
                self.assertEqual(parse_ijson(text), value, ascii(text))
        for text in bad:
            with self.assertRaises(JsonError, msg=ascii(text)):
                parse_ijson(text)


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
