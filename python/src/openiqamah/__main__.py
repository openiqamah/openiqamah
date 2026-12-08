"""openiqamah validate <file | https URL> [--now <RFC 3339 time>] [--draft] [--json]"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import asdict
from datetime import datetime, timezone

from ._check import CheckResult, Problem, check_feed
from ._schedule import oldest_version
from ._time import parse_instant
from .fetch import FetchError, fetch_feed

USAGE = """Usage: openiqamah validate <file | https URL> [--now <time>] [--draft] [--json]

Checks an Open Iqamah feed as SPEC section 4.3 says. Exit status: 0 when the feed can be used as it is,
1 when it is rejected or items are dropped, 2 for a usage error or a failed fetch.

  --now <time>  The current time (RFC 3339), to check the dates the feed covers. Default: now.
  --draft       Also read the draft of the next version, which may change until it is released.
  --json        Print the result as JSON."""


# What is printed can come from the feed, or from the server that sent it. These characters would run as terminal
# escape sequences, start a line that looks like one of this command's own, or reorder the text (SPEC 5.3), so they
# are printed as \uXXXX escapes instead.
_UNSAFE = re.compile("[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]")
_UNSAFE_IN_JSON = re.compile("[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]")


def _escaped(match: re.Match[str]) -> str:
    return f"\\u{ord(match[0]):04x}"


def _safe(text: str) -> str:
    return _UNSAFE.sub(_escaped, text)


def main(args: list[str] | None = None) -> int:
    args = sys.argv[1:] if args is None else args
    # A terminal or a pipe that is not UTF-8, as on Windows, can't take every character: print those as escapes
    # rather than fail.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    command, target, rest = (args + ["", ""])[0], (args + ["", ""])[1], args[2:]
    if command != "validate" or not target or target.startswith("-"):
        print(USAGE, file=sys.stderr)
        return 2
    now = datetime.now(timezone.utc)
    as_json = False
    draft = False
    i = 0
    while i < len(rest):
        if rest[i] == "--json":
            as_json = True
        elif rest[i] == "--draft":
            draft = True
        elif rest[i] == "--now" and i + 1 < len(rest) and parse_instant(rest[i + 1]):
            now = parse_instant(rest[i + 1])  # type: ignore[assignment]
            i += 1
        else:
            print(USAGE, file=sys.stderr)
            return 2
        i += 1

    try:
        if re.match(r"https?://", target, re.IGNORECASE):
            data = fetch_feed(target).body
        else:
            with open(target, "rb") as f:
                data = f.read()
    except FetchError as e:
        if e.rule == "size-limit":
            return _report(target, CheckResult(rejected=Problem("size-limit", "", str(e))), as_json, None)
        print(_safe(f"{target}: {e}"), file=sys.stderr)
        return 2
    except OSError as e:
        print(_safe(f"{target}: {e.strerror or e}"), file=sys.stderr)
        return 2
    try:
        result = check_feed(data, now=now, draft=draft)
    except ValueError as e:
        # A time at the very end of the calendar, whose date in the feed's time zone is past the year 9999.
        print(_safe(f"--now: {e}"), file=sys.stderr)
        return 2
    return _report(target, result, as_json, oldest_version(data) if result.accepted else None)


def _report(target: str, result: CheckResult, as_json: bool, oldest: str | None) -> int:
    status = 0 if result.accepted and not result.dropped else 1
    if as_json:
        # The same shape as the JavaScript CLI's output.
        out: dict[str, object] = {"target": target, "accepted": result.accepted}
        if result.version is not None:
            out["version"] = result.version
        if result.rejected is not None:
            out["rejected"] = asdict(result.rejected)
        out.update(schemaErrors=[asdict(p) for p in result.schema_errors], dropped=[asdict(p) for p in result.dropped],
                   warnings=[asdict(p) for p in result.warnings], unknownJumuahDates=result.unknown_jumuah_dates)
        if oldest:
            out["oldestVersion"] = oldest
        # json.dumps escapes U+0000 to U+001F inside strings. The rest only occur inside strings too.
        print(_UNSAFE_IN_JSON.sub(_escaped, json.dumps(out, indent=2, ensure_ascii=False)))
        return status

    def line(kind: str, p: Problem) -> None:
        print(_safe(f"  {kind} [{p.rule}] {p.path + ': ' if p.path else ''}{p.message}"))

    if not result.accepted and result.rejected:
        print(_safe(f"{target}: rejected"))
        for p in result.schema_errors or [result.rejected]:
            line("error", p)
        return status
    print(_safe(f"{target}: {'valid' if status == 0 else 'usable, with items dropped'} (version {result.version})"))
    for p in result.dropped:
        line("dropped", p)
    for p in result.warnings:
        line("warning", p)
    if oldest and oldest != result.version:
        print(f"  note: the feed is also valid as version {oldest}; declaring it lets older consumers read it "
              "(rule oldest-version).")
    return status


if __name__ == "__main__":
    sys.exit(main())
