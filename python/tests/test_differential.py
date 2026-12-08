"""
Compares this library with the JavaScript reference implementation on many documents: the conformance cases, the
examples, and variations of them. Runs only where Node and the built JavaScript library (js/dist) are present.
"""

from __future__ import annotations

import base64
import json
import random
import shutil
import subprocess
import unittest
from pathlib import Path

from openiqamah import check_feed, oldest_version

REPO = Path(__file__).resolve().parents[2]
JS = REPO / "js" / "dist" / "index.js"
NOW = "2026-03-01T12:00:00Z"

# Reads [{bytes (base64), now}] on stdin; prints what checkFeed and oldestVersion say about each.
NODE = """
import { checkFeed, oldestVersion } from %s;
let input = '';
for await (const chunk of process.stdin) input += chunk;
const out = JSON.parse(input).map(({ bytes, now }) => {
  const data = Buffer.from(bytes, 'base64');
  const r = checkFeed(data, { ...(now ? { now } : {}), draft: true });
  return { ...summary(r), oldest: oldestVersion(data) ?? null };
});
function summary(r) {
  const p = (x) => [x.rule, x.path];
  return {
    accepted: r.accepted, version: r.version ?? null,
    rejected: r.rejected ? [r.rejected.rule, r.rejected.rule === 'schema-valid' ? null : r.rejected.path] : null,
    schemaErrors: r.schemaErrors.length > 0,
    dropped: r.dropped.map(p), warnings: r.warnings.map(p), unknownJumuahDates: r.unknownJumuahDates,
    feed: r.feed ?? null,
  };
}
process.stdout.write(JSON.stringify(out));
"""


def python_summary(data: bytes, now: str | None) -> dict:
    r = check_feed(data, now=now, draft=True)
    p = lambda x: [x.rule, x.path]  # noqa: E731
    return {
        "accepted": r.accepted, "version": r.version,
        "rejected": [r.rejected.rule, None if r.rejected.rule == "schema-valid" else r.rejected.path] if r.rejected else None,
        "schemaErrors": bool(r.schema_errors),
        "dropped": [p(x) for x in r.dropped], "warnings": [p(x) for x in r.warnings],
        "unknownJumuahDates": r.unknown_jumuah_dates, "feed": r.feed, "oldest": oldest_version(data),
    }


def variations(doc: dict, rng: random.Random, count: int) -> list[bytes]:
    """Small changes to a valid document, each of which may or may not keep it valid."""
    edits = [
        lambda d: d["days"][0].update(fajr={"iqamah": rng.choice(["05:60", "24:00", "5:30", "05:30 ", "00:00"])}),
        lambda d: d["days"][-1].update(isha={"adhan": "23:50", "iqamah": rng.choice(["24:15", "29:59", "30:00", "23:40"])}),
        lambda d: d["days"][0].update(maghrib={"adhan": "19:00", "iqamah": "19:05", "additional": [{"iqamah": rng.choice(["19:30", "25:00", "18:00"])}] * rng.randint(0, 6)}),
        lambda d: d["days"][0].update(dhuhr={"iqamah": None, "additional": [{"iqamah": "13:00"}]}),
        lambda d: d["days"].append(dict(d["days"][0])),
        lambda d: d["days"].reverse(),
        lambda d: d["days"][0].update(date=rng.choice(["2026-02-29", "2028-02-29", "2026-13-01", "0000-01-01", "2026-1-01"])),
        lambda d: d["masjid"].update(timezone=rng.choice(["America/New_York", "US/Eastern", "Asia/Calcutta", "Mars/Olympus", "UTC", "Etc/GMT+5"])),
        lambda d: d["masjid"].update(name=rng.choice(["", " ", "x" * 201, "Masjid\u0000", 7])),
        lambda d: d["masjid"].update(website=rng.choice(["https://example.org", "http://example.org", "example.org", "https://", "https://a b.org"])),
        lambda d: d["masjid"].update(name=rng.choice(["Masjid \u202eAl", "Masjid \u2066x\u2069", "Masjid\nNoor", "\u0645\u0633\u062c\u062f\u200f", "Masjid\u0085"])),
        lambda d: d["days"][0].update(note=rng.choice(["a\u2028b", "a\tb", "a\r\n\r\nb", "\ufdd0", "\U0010ffff", "\U0001f54c"])),
        lambda d: d.update({"x-note": rng.choice(["a\nb", "\ufffe"])}),
        lambda d: d.update(jumuah=[{"khutbah": rng.choice(["13:15", None, "25:00"]), "date": rng.choice(["2026-03-06", "2026-03-07"])}]),
        lambda d: d.update(jumuah=[{"khutbah": None, "date": "2026-03-06"}, {"khutbah": "13:00", "date": "2026-03-06"}]),
        lambda d: d.update(jumuah=[{"khutbah": "13:00", "iqamah": rng.choice(["13:30", "12:00"])}]),
        lambda d: d.update(special=[{"name": "Eid", "date": "2026-03-20", "times": [rng.choice(["07:00", "26:00", "24:30"])]}]),
        lambda d: d.update(updatedAt=rng.choice(["2026-03-01T10:00:00Z", "2026-03-01T10:00:00+05:30", "2026-03-01 10:00", "2026-03-01T10:00:00.123Z"])),
        lambda d: d.update(extra=1),
        lambda d: d["masjid"].update(extra=True),
        lambda d: d.update(openiqamah=rng.choice(["0.1", "0.2", "0.3", "1.0", 0.2, "constructor", "toString", "__proto__"])),
        lambda d: d.pop(rng.choice(["masjid", "days", "openiqamah"])),
        lambda d: d["days"][0].update(asr={"adhan": "15:00", "iqamah": "14:59"}),
        lambda d: d["days"][0].update(asr={"adhan": "15:00", "iqamah": "15:00", "note": "n" * rng.choice([1, 280, 281, 1000])}),
    ]
    out = []
    for _ in range(count):
        d = json.loads(json.dumps(doc))
        for edit in rng.sample(edits, rng.choice([1, 1, 2, 3])):
            try:
                edit(d)
            except (KeyError, IndexError, TypeError, AttributeError):
                pass
        out.append(json.dumps(d).encode())
    return out


@unittest.skipUnless(shutil.which("node") and JS.exists(), "needs node and js/dist (npm run build --workspace js)")
class Differential(unittest.TestCase):
    def test_same_results_as_javascript(self) -> None:
        manifest = json.loads((REPO / "conformance" / "manifest.json").read_text("utf-8"))
        documents: list[tuple[bytes, str | None]] = []
        for case in manifest["cases"]:
            raw = (REPO / "conformance" / case["file"]).read_bytes()
            documents.append((raw.ljust(case["pad"], b" ") if "pad" in case else raw, case.get("now")))
        for path in sorted((REPO / "site" / "examples").rglob("*.json")):
            documents.append((path.read_bytes(), NOW))
        rng = random.Random(20260301)
        for raw, _ in list(documents):
            try:
                doc = json.loads(raw)
            except ValueError:
                continue
            if isinstance(doc, dict) and isinstance(doc.get("days"), list) and doc["days"]:
                documents += [(v, NOW) for v in variations(doc, rng, 25)]
        documents += [(b"", None), (b"null", None), (b"[]", None), (b"\xef\xbb\xbf{}", None), (b'{"a":1,"a":2}', None),
                      (b'{"openiqamah":"0.2"}', None), (b"\xff", None), (b'"\\ud800"', None), (b"[" * 200 + b"]" * 200, None)]

        payload = json.dumps([{"bytes": base64.b64encode(b).decode(), "now": now} for b, now in documents])
        script = NODE % json.dumps(JS.as_uri())
        js = json.loads(subprocess.run(["node", "--input-type=module", "-e", script], input=payload, capture_output=True,
                                       text=True, check=True).stdout)
        differ = 0
        for (data, now), expected in zip(documents, js, strict=True):
            got = python_summary(data, now)
            if got != expected:
                differ += 1
                with self.subTest(document=data[:300]):
                    self.assertEqual({k: v for k, v in got.items() if got[k] != expected[k]},
                                     {k: v for k, v in expected.items() if got[k] != expected[k]})
        self.assertGreater(len(documents), 500)


if __name__ == "__main__":
    unittest.main()
