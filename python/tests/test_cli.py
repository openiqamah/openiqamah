"""The command line: output, exit status and --json."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from openiqamah.__main__ import main

CASES = Path(__file__).resolve().parents[2] / "conformance" / "cases"


def run(*args: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        status = main(list(args))
    return status, out.getvalue(), err.getvalue()


class Cli(unittest.TestCase):
    def test_valid_with_warnings(self) -> None:
        status, out, err = run("validate", str(CASES / "0.2/coverage-short.json"), "--now", "2026-12-10T12:00:00Z")
        self.assertEqual(status, 0, err)
        self.assertIn("valid (version 0.2)", out)
        self.assertIn("warning [days-coverage]", out)

    def test_rejected(self) -> None:
        status, out, _ = run("validate", str(CASES / "0.2/days-out-of-order.json"))
        self.assertEqual(status, 1)
        self.assertIn("rejected", out)
        self.assertIn("[days-order]", out)

    def test_dropped(self) -> None:
        status, out, _ = run("validate", str(CASES / "0.2/jumuah-not-friday.json"))
        self.assertEqual(status, 1)
        self.assertIn("dropped [jumuah-friday] /jumuah/1", out)

    def test_json(self) -> None:
        status, out, _ = run("validate", str(CASES / "0.2/minimal.json"), "--json", "--now", "2026-12-10T12:00:00Z")
        self.assertEqual(status, 0)
        result = json.loads(out)
        self.assertEqual(result["accepted"], True)
        self.assertEqual(result["oldestVersion"], "0.1")
        self.assertNotIn("feed", result)
        self.assertEqual(list(result), ["target", "accepted", "version", "schemaErrors", "dropped", "warnings",
                                        "unknownJumuahDates", "oldestVersion"])

    def test_nothing_from_the_feed_reaches_the_terminal_as_a_control_character(self) -> None:
        hostile = ('{"openiqamah":"0.2","\\u001b]0;owned\\u0007\\n/tmp/x: valid":1,"x\\u009b\\u202e":2,'
                   '"masjid":{"name":"x","timezone":"UTC"},"updatedAt":"2026-12-07T15:00:00Z","days":[{"date":"2026-12-10"}]}')
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "feed.json"
            path.write_text(hostile, "utf-8")
            for args in [("validate", str(path)), ("validate", str(path), "--json")]:
                status, out, _ = run(*args)
                self.assertEqual(status, 1)
                self.assertNotRegex(out, "[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]")
                self.assertIn(r"\u001b]0;owned\u0007", out)
            self.assertEqual(json.loads(run("validate", str(path), "--json")[1])["schemaErrors"][0]["path"],
                             "/\x1b]0;owned\x07\n~1tmp~1x: valid")
            self.assertEqual(len(run("validate", str(path))[1].splitlines()), 3)

    def test_usage_errors_and_unreadable_files(self) -> None:
        for args in [(), ("check", "x"), ("validate", "x.json", "--now", "yesterday"),
                     ("validate", "x.json", "--now", "2026-12-10T12:00:00"), ("validate", str(CASES / "no-such-file.json")),
                     ("validate", "http://example.org/feed.json")]:
            self.assertEqual(run(*args)[0], 2, args)


if __name__ == "__main__":
    unittest.main()
