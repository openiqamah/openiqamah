"""What a checked feed says about a date: congregations with their instants, and Jumu'ah."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from ._check import PRAYERS, SCHEMAS, CheckResult, as_input
from ._json import JsonError, decode_utf8, parse_ijson
from ._time import add_days, date_in, day_number, resolve_time, weekday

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
    """
    Jumu'ah on a date (SPEC 3.6). Entries with that date replace the regular weekly schedule. The regular schedule
    applies only from the first date in `days` to the last: outside them the feed doesn't say.
    """
    feed = result.feed
    if weekday(date) != _FRIDAY:
        return JumuahStatus("not-friday")
    if feed is None or date in result.unknown_jumuah_dates:
        return JumuahStatus("unknown")
    every = feed.get("jumuah", [])
    dated = [j for j in every if j.get("date") == date]
    if dated and dated[0]["khutbah"] is None:
        return JumuahStatus("cancelled", note=dated[0].get("note"))
    if dated:
        return JumuahStatus("held", dated)
    covered = feed["days"][0]["date"] <= date <= feed["days"][-1]["date"]
    regular = [j for j in every if "date" not in j] if covered else []
    return JumuahStatus("held", regular) if regular else JumuahStatus("unknown")


def congregations_on(result: CheckResult, date: str) -> list[Occurrence]:
    """
    Every congregation on a date, in order. Daily prayers come only from `days`: a date the feed doesn't have has none
    (rule no-extrapolation). Jumu'ah follows `jumuah_on`. A congregation at an instant outside the years 0001 to 9999,
    which a datetime cannot hold, is left out.
    """
    feed = result.feed
    if feed is None:
        return []
    zone = feed["masjid"]["timezone"]
    found: list[Occurrence] = []

    def add(kind: Literal["prayer", "jumuah", "special"], name: str, time: str, **more: Any) -> None:
        try:
            at = resolve_time(date, time, zone)
        except ValueError:
            return
        found.append(Occurrence(kind, name, date, time, at, **more))

    day = next((d for d in feed["days"] if d["date"] == date), None)
    for name in PRAYERS:
        prayer = day.get(name) if day else None
        if not prayer or prayer["iqamah"] is None:
            continue
        add("prayer", name, prayer["iqamah"], main=True)
        for c in prayer.get("additional", []):
            add("prayer", name, c["iqamah"], main=False, location=c.get("location"), note=c.get("note"))
    jumuah = jumuah_on(result, date)
    if jumuah.status == "held":
        for j in jumuah.entries:
            if j["khutbah"] is not None:
                add("jumuah", "jumuah", j["khutbah"], location=j.get("location"), note=j.get("note"), iqamah=j.get("iqamah"))
    for s in feed.get("special", []):
        if s["date"] == date:
            for time in s["times"]:
                add("special", s["name"], time, location=s.get("location"), note=s.get("note"))
    return sorted(found, key=lambda o: o.at)


def next_congregation(result: CheckResult, now: datetime) -> Occurrence | None:
    """The next congregation that starts after `now` (an aware datetime), within the dates the feed covers."""
    feed = result.feed
    if feed is None:
        return None
    if now.utcoffset() is None:
        raise ValueError("now must be an aware datetime")
    # Only the feed's own dates, and Fridays for the regular Jumu'ah, can have a congregation: looking at every date in
    # between would take millions of steps for a feed with a date far in the future.
    dated = {d["date"] for d in feed["days"]} | {s["date"] for s in feed.get("special", [])}
    dated |= {j["date"] for j in feed.get("jumuah", []) if "date" in j}
    # From yesterday: an entry for yesterday at 24:30 is tonight.
    today = day_number(date_in(feed["masjid"]["timezone"], now))
    start = add_days("1970-01-01", today - 1) if today > day_number("0000-01-01") else "0000-01-01"
    dates = sorted(d for d in dated if d >= start)
    # The Fridays from `start` to the last date in `days` that have no entry of their own: each has the regular Jumu'ah.
    first_day, last_day = feed["days"][0]["date"], feed["days"][-1]["date"]
    regular = any("date" not in j for j in feed.get("jumuah", []))
    begin = max(start, first_day)
    end = day_number(last_day)
    friday = day_number(begin) + (_FRIDAY - weekday(begin)) % 7 if regular and begin <= last_day else end + 1
    k = 0

    def next_date() -> str | None:
        """The next date to look at: the earlier of the next date with an entry, and the next Friday without one."""
        nonlocal friday, k
        regular_friday = None
        while friday <= end and regular_friday is None:
            date = add_days("1970-01-01", friday)
            if date not in dated:
                regular_friday = date
            friday += 7
        d = dates[k] if k < len(dates) else None
        if regular_friday is not None and (d is None or regular_friday < d):
            return regular_friday
        if regular_friday is not None:
            friday -= 7  # not used yet: look at it again next time
        if d is not None:
            k += 1
        return d

    def upcoming(date: str) -> Occurrence | None:
        return next((o for o in congregations_on(result, date) if o.at > now), None)

    date = next_date()
    while date is not None:
        following = next_date()
        found = upcoming(date)
        if found:
            # A time from 24:00 is on the next date, where an earlier congregation of that date may come before it.
            tomorrow = upcoming(following) if following is not None and day_number(following) == day_number(date) + 1 else None
            return tomorrow if tomorrow and tomorrow.at < found.at else found
        date = following
    return None


def oldest_version(document: bytes | str) -> str | None:
    """
    The oldest version whose schema the document is valid in, read as that version (rule oldest-version): what a
    producer should declare. None when it is valid in none.
    """
    document = as_input(document)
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
