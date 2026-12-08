"""Checking a document as SPEC 4.3 says: parse, schema, the whole document, items, then warnings."""

from __future__ import annotations

import copy
import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from importlib import resources
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ._json import JsonError, decode_utf8, parse_ijson, quoted
from ._schema import Schema
from ._time import date_in, day_number, is_real_date, minutes, parse_instant, resolve_time, weekday

MAX_BYTES = 1_048_576
PRAYERS = ("fajr", "dhuhr", "asr", "maghrib", "isha")
FRIDAY = 5
NOON = 12 * 60

_data = resources.files("openiqamah") / "data"


def _schema(version: str) -> Schema:
    return Schema(json.loads((_data / f"schema-{version}.json").read_text("utf-8")))


SCHEMAS: dict[str, Schema] = {version: _schema(version) for version in ("0.1", "0.2")}
"""The schema of each released version. A consumer reads them all (rule read-older)."""
DRAFTS: dict[str, Schema] = {"0.3": _schema("0.3")}
"""The schema of the next version's draft, read only with `draft=True`. It may change until it is released."""

# The characters SPEC 3.10 forbids in text (rule text-chars): controls, line breaks and bidirectional formatting.
_UNSAFE_TEXT = re.compile("[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]")
_BREAKS = re.compile("[\t\n\v\f\r\u0085\u2028\u2029]+")
_UNSAFE_OTHERS = re.compile("[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]")


def plain_text(text: str) -> str:
    """
    A string as it may be shown (rule display-controls): each run of tabs and line breaks becomes one space, and the
    other characters that SPEC 3.10 forbids are removed. Documents of 0.1 and 0.2 can have them.
    """
    return _UNSAFE_OTHERS.sub("", _BREAKS.sub(" ", text))
TIMEZONES: frozenset[str] = frozenset((_data / "timezones.txt").read_text("utf-8").split())


@dataclass(frozen=True)
class Problem:
    """A rule broken by a document. `rule` is an ID from SPEC Appendix A; `path` a JSON Pointer into the document."""

    rule: str
    path: str
    message: str


@dataclass
class CheckResult:
    accepted: bool = False
    """True when the document can be used. Items in `dropped` are still not to be used."""
    version: str | None = None
    """The `openiqamah` version the document declares, when it could be read."""
    rejected: Problem | None = None
    """Why the document was rejected: the first check that failed."""
    schema_errors: list[Problem] = field(default_factory=list)
    dropped: list[Problem] = field(default_factory=list)
    warnings: list[Problem] = field(default_factory=list)
    feed: dict[str, Any] | None = None
    """The document without the dropped items. Present when accepted."""
    unknown_jumuah_dates: list[str] = field(default_factory=list)
    """Fridays the feed both cancels and schedules: show nothing for them, not the regular schedule."""


class _Rejected(Exception):
    def __init__(self, problem: Problem) -> None:
        super().__init__(problem.message)
        self.problem = problem


def _reject(rule: str, path: str, message: str) -> None:
    raise _Rejected(Problem(rule, path, message))


def as_input(document: object) -> bytes | str:
    """The document as bytes or a string. Any other value is refused, rather than read in some way of its own."""
    if isinstance(document, (bytes, str)):
        return document
    if isinstance(document, (bytearray, memoryview)):
        return bytes(document)
    raise TypeError("The document must be bytes or a string.")


def _read(given: object) -> Any:
    document = as_input(given)
    size = len(document.encode("utf-8", "surrogatepass")) if isinstance(document, str) else len(document)
    if size > MAX_BYTES:
        _reject("size-limit", "", f"The document is {size} bytes; the limit is {MAX_BYTES}.")
    try:
        if isinstance(document, str):
            if document.startswith("\ufeff"):
                _reject("json-utf8", "", "The document starts with a byte order mark.")
            return parse_ijson(document)
        return parse_ijson(decode_utf8(document))
    except JsonError as e:
        _reject(e.rule, "", str(e))


def check_feed(document: bytes | str, now: datetime | str | None = None, *, draft: bool = False) -> CheckResult:
    """
    Checks a document: bytes as fetched, or a string. Never raises for a bad document: see `rejected`.
    Given `now`, the dates the feed covers are checked too (rules feed-ended and days-coverage): an aware datetime, or
    RFC 3339 text such as `2026-12-07T15:00:00Z`. With `draft`, documents of the draft version (DRAFTS) are read too,
    to test them: don't publish a feed that needs it.

    Raises TypeError for a document of another kind, and ValueError for a `now` that is not such a time.
    """
    result = CheckResult()
    at = None if now is None else _instant(now)
    try:
        doc = _read(document)
        version = doc.get("openiqamah") if isinstance(doc, dict) else None
        if isinstance(version, str):
            result.version = version
        schema = None
        if isinstance(version, str):
            schema = SCHEMAS.get(version) or (DRAFTS.get(version) if draft else None)
        if schema is None:
            if isinstance(version, str) and version in DRAFTS:
                _reject("schema-valid", "/openiqamah", f"{version} is a draft, not released: it may still change.")
            _reject("schema-valid", "/openiqamah", f"No schema for version {quoted(version)}.")
        else:
            errors = schema.errors(doc)
            if errors:
                # In the order of their paths, compared as the JavaScript library compares strings, so that both
                # name the same first problem.
                errors.sort(key=lambda e: e[0].encode("utf-16-be", "surrogatepass"))
                result.schema_errors = [Problem("schema-valid", path, message) for path, message in errors]
                first = result.schema_errors[0]
                _reject(first.rule, first.path, first.message)
        _check_whole(doc)
        feed = copy.deepcopy(doc)
        # Before _check_items, which removes items from lists: the paths are still the document's.
        text = _check_text(feed)
        _check_items(feed, result)
        # A dropped item is not checked further (SPEC 4.3), so it gets no warning either: none at its path or below it.
        dropped = {d.path for d in result.dropped}
        result.warnings.extend(w for w in text if not _at_or_below(w.path, dropped))
        if at is not None:
            _check_coverage(feed, at, result)
        result.accepted = True
        result.feed = feed
    except _Rejected as e:
        result.rejected = e.problem
    return result


def _at_or_below(path: str, paths: set[str]) -> bool:
    """Whether `path`, or a path above it, is in `paths`."""
    end = len(path)
    while end > 0:
        if path[:end] in paths:
            return True
        end = path.rfind("/", 0, end)
    return False


def _instant(now: datetime | str) -> datetime:
    if isinstance(now, str):
        at = parse_instant(now)
        if at is None:
            raise ValueError("now is not a time: give an aware datetime, or RFC 3339 text such as 2026-12-07T15:00:00Z")
        return at
    if now.utcoffset() is None:
        raise ValueError("now must be an aware datetime, or a time with an offset")
    return now.astimezone(timezone.utc)


def _check_whole(feed: dict[str, Any]) -> None:
    zone = feed["masjid"]["timezone"]
    if zone not in TIMEZONES:
        _reject("timezone-known", "/masjid/timezone", f"{zone} is not in the IANA time zone database.")
    try:
        ZoneInfo(zone)
    except (ZoneInfoNotFoundError, ValueError):
        # The name is real, but times can't be resolved without its rules: say so, rather than fail later.
        _reject("timezone-known", "/masjid/timezone",
                f"{zone} is in the IANA time zone database, but not in this system's copy: install the tzdata package.")
    dated = [(f"/days/{i}/date", d["date"]) for i, d in enumerate(feed["days"])]
    dated += [(f"/jumuah/{i}/date", j["date"]) for i, j in enumerate(feed.get("jumuah", [])) if "date" in j]
    dated += [(f"/special/{i}/date", s["date"]) for i, s in enumerate(feed.get("special", []))]
    for path, date in dated:
        if not is_real_date(date):
            _reject("date-exists", path, f"{date} does not exist.")
    days = feed["days"]
    for i in range(1, len(days)):
        if days[i - 1]["date"] >= days[i]["date"]:
            _reject("days-order", f"/days/{i}/date",
                    f"{days[i]['date']} comes after {days[i - 1]['date']}: dates must ascend, each once.")


def _check_items(feed: dict[str, Any], result: CheckResult) -> None:
    """Drops items (iqamah-after-adhan, jumuah-friday, jumuah-cancel-alone), and warns (late-times-written)."""

    def drop(rule: str, path: str, message: str) -> None:
        result.dropped.append(Problem(rule, path, message))

    for i, day in enumerate(feed["days"]):
        for name in PRAYERS:
            prayer = day.get(name)
            if prayer is None:
                continue
            path = f"/days/{i}/{name}"
            adhan = minutes(prayer["adhan"]) if "adhan" in prayer else None
            if adhan is not None and prayer["iqamah"] is not None and minutes(prayer["iqamah"]) < adhan:
                drop("iqamah-after-adhan", path,
                     f"{day['date']} {name}: iqamah {prayer['iqamah']} is before adhan {prayer['adhan']}.")
                del day[name]
                continue
            if "additional" in prayer:
                kept = []
                for k, c in enumerate(prayer["additional"]):
                    if adhan is None or minutes(c["iqamah"]) >= adhan:
                        kept.append(c)
                    else:
                        drop("iqamah-after-adhan", f"{path}/additional/{k}",
                             f"{day['date']} {name}: additional iqamah {c['iqamah']} is before adhan {prayer['adhan']}.")
                if kept:
                    prayer["additional"] = kept
                else:
                    del prayer["additional"]
            if name in ("maghrib", "isha"):
                times = [prayer.get("adhan"), prayer["iqamah"], *(c["iqamah"] for c in prayer.get("additional", []))]
                early = next((t for t in times if isinstance(t, str) and minutes(t) < NOON), None)
                if early:
                    result.warnings.append(Problem(
                        "late-times-written", path,
                        f"{day['date']} {name} at {early} is before noon: a time after midnight is written 24:00 to 29:59.",
                    ))

    if "jumuah" not in feed:
        return
    gone: set[int] = set()
    by_date: dict[str, list[int]] = {}
    for k, j in enumerate(feed["jumuah"]):
        if "date" not in j:
            continue
        if weekday(j["date"]) != FRIDAY:
            drop("jumuah-friday", f"/jumuah/{k}", f"Jumu'ah on {j['date']}, which is not a Friday.")
            gone.add(k)
            continue
        by_date.setdefault(j["date"], []).append(k)
    for date, entries in by_date.items():
        if len(entries) > 1 and any(feed["jumuah"][k]["khutbah"] is None for k in entries):
            for k in entries:
                drop("jumuah-cancel-alone", f"/jumuah/{k}", f"Jumu'ah on {date} is both cancelled and scheduled.")
                gone.add(k)
            result.unknown_jumuah_dates.append(date)
    feed["jumuah"] = [j for k, j in enumerate(feed["jumuah"]) if k not in gone]
    if not feed["jumuah"]:
        del feed["jumuah"]


def _check_text(feed: dict[str, Any]) -> list[Problem]:
    """
    A warning for each string with a character SPEC 3.10 forbids (text-chars), at its path in `feed` as it is now, and
    each such string made safe to show (display-controls). The schema of 0.3 and later rejects them; older versions
    allow them. Extensions (x- fields) are left as they are: their consumers decide.
    """
    warnings: list[Problem] = []

    def visit(node: Any, path: str) -> Any:
        if isinstance(node, str):
            if not _UNSAFE_TEXT.search(node):
                return node
            warnings.append(Problem(
                "text-chars", path,
                "A control character, line break or bidirectional formatting character: removed before it is shown.",
            ))
            return plain_text(node)
        if isinstance(node, list):
            for i, item in enumerate(node):
                node[i] = visit(item, f"{path}/{i}")
        elif isinstance(node, dict):
            for name in node:
                if not name.startswith("x-"):
                    node[name] = visit(node[name], f"{path}/{name.replace('~', '~0').replace('/', '~1')}")
        return node

    visit(feed, "")
    return warnings


def _check_coverage(feed: dict[str, Any], now: datetime, result: CheckResult) -> None:
    zone = feed["masjid"]["timezone"]
    today = date_in(zone, now)
    days = feed["days"]
    last = days[-1]["date"]
    path = f"/days/{len(days) - 1}/date"
    # Days are counted, not written out as dates: 13 days after today can be past the year 9999.
    days_left = day_number(last) - day_number(today)

    def late_times(name: str) -> list[str]:
        prayer = days[-1].get(name)
        if not prayer:
            return []
        return [t for t in (prayer["iqamah"], *(c["iqamah"] for c in prayer.get("additional", []))) if t is not None]

    def after_now(time: str) -> bool:
        try:
            return resolve_time(last, time, zone) > now
        except ValueError:
            return False

    # Yesterday's entry can still have a time to come: an Isha at 24:30 is tonight until half past midnight.
    to_come = days_left == -1 and any(after_now(t) for t in late_times("maghrib") + late_times("isha"))
    if days_left < 0 and not to_come:
        result.warnings.append(Problem("feed-ended", path, f"The last date is {last}, before today ({today})."))
    elif days_left < 13:
        result.warnings.append(Problem(
            "days-coverage", path,
            f"The feed ends on {last}: it should cover at least 14 days, from today ({today}).",
        ))
