"""Dates, times and time zones (SPEC 3.4), with the platform's time zone data through zoneinfo.

Dates are handled as proleptic Gregorian day numbers, not `datetime.date`, so that every date the schema allows works,
from year 0000.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

_DATE = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})\Z", re.ASCII)
_TIME = re.compile(r"([0-9]{2}):([0-5][0-9])\Z", re.ASCII)


def _days_from_civil(y: int, m: int, d: int) -> int:
    # Howard Hinnant's algorithm: days since 1970-01-01.
    y -= m <= 2
    era = y // 400
    yoe = y - era * 400
    doy = (153 * (m + (-3 if m > 2 else 9)) + 2) // 5 + d - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    return era * 146097 + doe - 719468


def _civil_from_days(z: int) -> tuple[int, int, int]:
    z += 719468
    era = z // 146097
    doe = z - era * 146097
    yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
    doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    mp = (5 * doy + 2) // 153
    d = doy - (153 * mp + 2) // 5 + 1
    m = mp + (3 if mp < 10 else -9)
    return yoe + era * 400 + (m <= 2), m, d


def _parts(date: str) -> tuple[int, int, int]:
    m = _DATE.match(date)
    if not m:
        raise ValueError(f"Not a date: {date!r}")
    return int(m[1]), int(m[2]), int(m[3])


def _format(y: int, m: int, d: int) -> str:
    return f"{y:04d}-{m:02d}-{d:02d}"


def is_real_date(date: str) -> bool:
    """Whether a `YYYY-MM-DD` date exists in the Gregorian calendar (rule date-exists)."""
    try:
        y, m, d = _parts(date)
    except ValueError:
        return False
    return 1 <= m <= 12 and d >= 1 and _civil_from_days(_days_from_civil(y, m, d)) == (y, m, d)


def add_days(date: str, days: int) -> str:
    return _format(*_civil_from_days(_days_from_civil(*_parts(date)) + days))


def weekday(date: str) -> int:
    """0 is Sunday, 5 is Friday, as in JavaScript. A date's weekday does not depend on a time zone."""
    return (_days_from_civil(*_parts(date)) + 4) % 7


def minutes(time: str) -> int:
    """Minutes from the start of the entry's date: `24:15` is 1455. This is how SPEC 3.4 compares times."""
    m = _TIME.match(time)
    if not m:
        raise ValueError(f"Not a time: {time!r}")
    return int(m[1]) * 60 + int(m[2])


def resolve_time(date: str, time: str, zone: str) -> datetime:
    """
    The instant of a time on an entry's date in the masjid's time zone (rule local-time), as an aware UTC datetime.

    A time from 24:00 is on the next date. A time that does not exist, because clocks went forward, moves later by the
    length of the gap; a time that happens twice, because clocks went back, is the first. That is what zoneinfo does
    with fold=0. Raises ZoneInfoNotFoundError for a time zone the platform lacks.
    """
    total = minutes(time)
    y, m, d = _civil_from_days(_days_from_civil(*_parts(date)) + total // 1440)
    wall = datetime(y, m, d, (total % 1440) // 60, total % 60, tzinfo=ZoneInfo(zone), fold=0)
    return wall.astimezone(timezone.utc)


def date_in(zone: str, at: datetime) -> str:
    """The date in a time zone at an instant: "today" for a feed is the date in `masjid.timezone`."""
    return at.astimezone(ZoneInfo(zone)).date().isoformat()
