"""Checking a document as SPEC 4.3 says: parse, schema, the whole document, items, then warnings."""

from __future__ import annotations

import copy
import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from importlib import resources
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ._json import JsonError, decode_utf8, parse_ijson
from ._schema import Schema
from ._time import add_days, date_in, is_real_date, minutes, weekday

MAX_BYTES = 1_048_576
PRAYERS = ("fajr", "dhuhr", "asr", "maghrib", "isha")
FRIDAY = 5
NOON = 12 * 60

_data = resources.files("openiqamah") / "data"
SCHEMAS: dict[str, Schema] = {
    version: Schema(json.loads((_data / f"schema-{version}.json").read_text("utf-8"))) for version in ("0.1", "0.2")
}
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


def _read(document: bytes | str) -> Any:
    size = len(document.encode("utf-8", "surrogatepass")) if isinstance(document, str) else len(document)
    if size > MAX_BYTES:
        _reject("size-limit", "", f"The document is {size} bytes; the limit is {MAX_BYTES}.")
    try:
        if isinstance(document, str):
            if document.startswith("﻿"):
                _reject("json-utf8", "", "The document starts with a byte order mark.")
            return parse_ijson(document)
        return parse_ijson(decode_utf8(document))
    except JsonError as e:
        _reject(e.rule, "", str(e))


def check_feed(document: bytes | str, now: datetime | str | None = None) -> CheckResult:
    """
    Checks a document: bytes as fetched, or a string. Never raises for a bad document: see `rejected`.
    Given `now`, the dates the feed covers are checked too (rules feed-ended and days-coverage).
    """
    result = CheckResult()
    try:
        doc = _read(document)
        version = doc.get("openiqamah") if isinstance(doc, dict) else None
        if isinstance(version, str):
            result.version = version
        schema = SCHEMAS.get(version) if isinstance(version, str) else None
        if schema is None:
            _reject("schema-valid", "/openiqamah", f"No schema for version {json.dumps(version)}.")
        else:
            errors = schema.errors(doc)
            if errors:
                result.schema_errors = [Problem("schema-valid", path, message) for path, message in errors]
                first = result.schema_errors[0]
                _reject(first.rule, first.path, first.message)
        _check_whole(doc)
        feed = copy.deepcopy(doc)
        _check_items(feed, result)
        if now is not None:
            _check_coverage(feed, _instant(now), result)
        result.accepted = True
        result.feed = feed
    except _Rejected as e:
        result.rejected = e.problem
    return result


def _instant(now: datetime | str) -> datetime:
    if isinstance(now, str):
        now = datetime.fromisoformat(now.replace("Z", "+00:00"))
    if now.tzinfo is None:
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


def _check_coverage(feed: dict[str, Any], now: datetime, result: CheckResult) -> None:
    today = date_in(feed["masjid"]["timezone"], now)
    days = feed["days"]
    last = days[-1]["date"]
    path = f"/days/{len(days) - 1}/date"
    if last < today:
        result.warnings.append(Problem("feed-ended", path, f"The last date is {last}, before today ({today})."))
    elif last < add_days(today, 13):
        result.warnings.append(Problem(
            "days-coverage", path,
            f"The feed ends on {last}: it should cover at least the next 14 days from today ({today}).",
        ))
