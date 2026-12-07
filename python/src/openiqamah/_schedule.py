"""What a checked feed says about a date: congregations with their instants, and Jumu'ah."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from ._check import PRAYERS, SCHEMAS, CheckResult
from ._json import JsonError, decode_utf8, parse_ijson
from ._time import add_days, date_in, resolve_time, weekday

_FRIDAY = 5


@dataclass(frozen=True)
class Occurrence:
    kind: Literal["prayer", "jumuah", "special"]
    name: str
    """The prayer (`fajr` to `isha`), `jumuah`, or the special prayer's name."""
    date: str
    """The date of the entry, which for a time from 24:00 is the day before the instant's own date."""
    time: str
    """When the congregation starts: the iqamah, or for Jumu'ah the khutbah."""
    at: datetime
    main: bool | None = None
    """For a daily prayer: False for an `additional` congregation."""
    location: str | None = None
    note: str | None = None
    iqamah: str | None = None
    """Jumu'ah only: when the prayer itself starts."""


@dataclass(frozen=True)
class JumuahStatus:
    status: Literal["held", "cancelled", "unknown", "not-friday"]
    """`unknown`: the feed doesn't say, or contradicts itself (rule jumuah-cancel-alone)."""
    entries: list[dict[str, Any]] = field(default_factory=list)
    note: str | None = None


def jumuah_on(result: CheckResult, date: str) -> JumuahStatus:
    """Jumu'ah on a date: dated entries for it replace the regular weekly schedule (SPEC 3.6)."""
    feed = result.feed
    if weekday(date) != _FRIDAY:
        return JumuahStatus("not-friday")
    if feed is None or date in result.unknown_jumuah_dates:
        return JumuahStatus("unknown")
    every = feed.get("jumuah", [])
    dated = [j for j in every if j.get("date") == date]
    if dated and dated[0]["khutbah"] is None:
        return JumuahStatus("cancelled", note=dated[0].get("note"))
    entries = dated or [j for j in every if "date" not in j]
    return JumuahStatus("held", entries) if entries else JumuahStatus("unknown")


def congregations_on(result: CheckResult, date: str) -> list[Occurrence]:
    """
    Every congregation on a date, in order. Daily prayers come only from `days`: a date the feed doesn't have has none
    (rule no-extrapolation). Jumu'ah follows `jumuah_on`.
    """
    feed = result.feed
    if feed is None:
        return []
    zone = feed["masjid"]["timezone"]
    found: list[Occurrence] = []
    day = next((d for d in feed["days"] if d["date"] == date), None)
    for name in PRAYERS:
        prayer = day.get(name) if day else None
        if not prayer or prayer["iqamah"] is None:
            continue
        found.append(Occurrence("prayer", name, date, prayer["iqamah"], resolve_time(date, prayer["iqamah"], zone), main=True))
        for c in prayer.get("additional", []):
            found.append(Occurrence("prayer", name, date, c["iqamah"], resolve_time(date, c["iqamah"], zone),
                                    main=False, location=c.get("location"), note=c.get("note")))
    jumuah = jumuah_on(result, date)
    if jumuah.status == "held":
        for j in jumuah.entries:
            if j["khutbah"] is None:
                continue
            found.append(Occurrence("jumuah", "jumuah", date, j["khutbah"], resolve_time(date, j["khutbah"], zone),
                                    location=j.get("location"), note=j.get("note"), iqamah=j.get("iqamah")))
    for s in feed.get("special", []):
        if s["date"] != date:
            continue
        for time in s["times"]:
            found.append(Occurrence("special", s["name"], date, time, resolve_time(date, time, zone),
                                    location=s.get("location"), note=s.get("note")))
    return sorted(found, key=lambda o: o.at)


def next_congregation(result: CheckResult, now: datetime) -> Occurrence | None:
    """The next congregation that starts after `now` (an aware datetime), within the dates the feed covers."""
    feed = result.feed
    if feed is None:
        return None
    if now.tzinfo is None:
        raise ValueError("now must be an aware datetime")
    # Only the feed's own dates, and Fridays for the regular Jumu'ah, can have a congregation: looking at every date in
    # between would take millions of steps for a feed with a date far in the future.
    dated = {d["date"] for d in feed["days"]} | {s["date"] for s in feed.get("special", [])}
    dated |= {j["date"] for j in feed.get("jumuah", []) if "date" in j}
    if not dated:
        return None
    last = max(dated)
    # From yesterday: an entry for yesterday at 24:30 is tonight.
    start = add_days(date_in(feed["masjid"]["timezone"], now), -1)
    dates = sorted(d for d in dated if d >= start)
    regular = any("date" not in j for j in feed.get("jumuah", []))
    # The Fridays from `start` up to `last` that have no date of their own: each has the regular Jumu'ah. Dates are
    # compared as text, so a year past 9999 ends the walk too.
    friday = add_days(start, (_FRIDAY - weekday(start)) % 7) if regular else None

    def next_friday() -> str | None:
        nonlocal friday
        while friday is not None and len(friday) == 10 and friday <= last and friday in dated:
            friday = add_days(friday, 7)
        return friday if friday is not None and len(friday) == 10 and friday <= last else None

    k = 0
    while True:
        f = next_friday()
        d = dates[k] if k < len(dates) else None
        if f is not None and (d is None or f < d):
            date = f
            friday = add_days(f, 7)
        elif d is not None:
            date = d
            k += 1
        else:
            return None
        upcoming = next((o for o in congregations_on(result, date) if o.at > now), None)
        if upcoming:
            return upcoming


def oldest_version(document: bytes | str) -> str | None:
    """
    The oldest version whose schema the document is valid in, read as that version (rule oldest-version): what a
    producer should declare. None when it is valid in none.
    """
    try:
        doc = parse_ijson(document if isinstance(document, str) else decode_utf8(document))
    except JsonError:
        return None
    if not isinstance(doc, dict):
        return None
    for version in sorted(SCHEMAS, key=lambda v: tuple(int(p) for p in v.split("."))):
        if SCHEMAS[version].is_valid({**doc, "openiqamah": version}):
            return version
    return None
