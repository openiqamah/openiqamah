"""The command line: output, exit status and --json."""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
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

    def test_now_takes_an_rfc_3339_time_and_nothing_looser(self) -> None:
        file = str(CASES / "0.2/minimal.json")
        for now in ["2026-12-10T12:00:00Z", "2026-12-10t12:00:00.5-05:00"]:
            self.assertEqual(run("validate", file, "--now", now)[0], 0, now)
        # datetime.fromisoformat reads some of these, and which ones depends on the Python version.
        for now in ["December 10, 2026", "2026-12-10", "2026-12-10T12:00:00", "2026-02-30T12:00:00Z", "10000-01-01T00:00:00Z",
                    "20261210T120000Z", "2026-W50-4T12:00:00+00:00", "2026-12-10T12Z", "2026-12-10T12:00:00+00"]:
            status, _, err = run("validate", file, "--now", now)
            self.assertEqual(status, 2, now)
            self.assertIn("Usage", err)
        # The last day of the calendar is a day later in Kiritimati: a usage error, not a traceback.
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "east.json"
            path.write_text(json.dumps({"openiqamah": "0.2", "masjid": {"name": "M", "timezone": "Pacific/Kiritimati"},
                                        "updatedAt": "2026-12-07T15:00:00Z", "days": [{"date": "2026-12-10"}]}), "utf-8")
            status, _, err = run("validate", str(path), "--now", "9999-12-31T12:00:00Z")
            self.assertEqual(status, 2)
            self.assertRegex(err, r"\A--now: ")

    def test_output_that_the_terminal_cannot_encode_is_escaped(self) -> None:
        # Redirected output on Windows is cp1252 by default, and a feed's names are often Arabic.
        doc = {"openiqamah": "0.2", "masjid": {"name": "M", "timezone": "UTC"}, "updatedAt": "2026-12-07T15:00:00Z",
               "days": [{"date": "2026-12-10"}], "\u0645\u0644\u0627\u062d\u0638\u0629": 1}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "feed.json"
            path.write_text(json.dumps(doc), "utf-8")
            for encoding, args in [("cp1252", []), ("ascii", ["--json"])]:
                done = subprocess.run([sys.executable, "-m", "openiqamah", "validate", str(path), *args], capture_output=True,
                                      env={**os.environ, "PYTHONIOENCODING": encoding, "PYTHONPATH": os.pathsep.join(sys.path)})
                self.assertEqual(done.returncode, 1, done.stderr.decode(errors="replace"))
                self.assertIn(b"rejected", done.stdout)
                self.assertNotIn(b"Traceback", done.stderr)

    def test_usage_errors_and_unreadable_files(self) -> None:
        for args in [(), ("check", "x"), ("validate", "x.json", "--now", "yesterday"),
                     ("validate", "x.json", "--now", "2026-12-10T12:00:00"), ("validate", str(CASES / "no-such-file.json")),
                     ("validate", "http://example.org/feed.json")]:
            self.assertEqual(run(*args)[0], 2, args)


if __name__ == "__main__":
    unittest.main()
