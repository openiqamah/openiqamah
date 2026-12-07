"""
Read and validate Open Iqamah feeds: the iqamah times a masjid publishes at /.well-known/iqamah.json.

This is the Python implementation of https://openiqamah.org, with no dependencies beyond the standard library.
Fetching feeds from the network, with the protections SPEC 5.2 requires, is in `openiqamah.fetch`.
"""

from ._check import MAX_BYTES, PRAYERS, SCHEMAS, TIMEZONES, CheckResult, Problem, check_feed
from ._json import JsonError, decode_utf8, parse_ijson
from ._schedule import JumuahStatus, Occurrence, congregations_on, jumuah_on, next_congregation, oldest_version
from ._time import add_days, date_in, is_real_date, minutes, resolve_time, weekday

__version__ = "0.2.0.dev0"
TZDB_VERSION = "2026f"
"""The IANA time zone database release that TIMEZONES lists: the one the conformance suite names."""

__all__ = [
    "MAX_BYTES", "PRAYERS", "SCHEMAS", "TIMEZONES", "TZDB_VERSION", "CheckResult", "JsonError", "JumuahStatus",
    "Occurrence", "Problem", "add_days", "check_feed", "congregations_on", "date_in", "decode_utf8", "is_real_date",
    "jumuah_on", "minutes", "next_congregation", "oldest_version", "parse_ijson", "resolve_time", "weekday",
]
