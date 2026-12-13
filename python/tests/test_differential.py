"""
Compares this library with the JavaScript reference implementation on many documents: the conformance cases, the
examples, and variations of them. Runs only where Node and the built JavaScript library (js/dist) are present; with
OPENIQAMAH_REQUIRE_JS set, as in CI and before a release, it fails there instead of being skipped.
"""

from __future__ import annotations

import base64
import json
import os
import random
import shutil
import subprocess
import unittest
from pathlib import Path

from openiqamah import check_feed, oldest_version
from openiqamah.fetch import feed_links

REPO = Path(__file__).resolve().parents[2]
JS = REPO / "js" / "dist" / "index.js"
NOW = "2026-03-01T12:00:00Z"
REQUIRED = bool(os.environ.get("OPENIQAMAH_REQUIRE_JS"))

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
    rejected: r.rejected ? [r.rejected.rule, r.rejected.path] : null,
    schemaErrors: r.schemaErrors.length > 0,
    dropped: r.dropped.map(p), warnings: r.warnings.map(p), unknownJumuahDates: r.unknownJumuahDates,
    feed: r.feed ?? null,
  };
}
process.stdout.write(JSON.stringify(out));
"""


# Reads [[html, header]] on stdin; prints what feedLinks finds in each.
NODE_LINKS = """
import { feedLinks } from %s;
let input = '';
for await (const chunk of process.stdin) input += chunk;
process.stdout.write(JSON.stringify(JSON.parse(input).map(([html, header]) => feedLinks(html, header))));
"""

HTML_PIECES = [
    "<link", " rel=", " rel=\"", " REL='", "iqamah", "IQAMAH", " href=", " href=\"", "https://a.example/f.json", "https://b.example/g.json",
    "\"", "'", ">", "/>", "<", "</", "<!", "<?", "<!--", "-->", "--!>", "<!-->", "<script>", "<script ", "</script>", "</script ",
    "<SCRIPT>", "<style>", "</style>", "<title>", "</title>", "</TITLE >", "<noscript>", "</noscript>", "<template>", "<head>",
    "</head>", "<html>", "<body>", "</body>", "<meta content=", "<base href=", "<div>", "<p>", "<br>", "</br>", "</p>", "x", "=",
    "/", " ", "\t", "\n", "\f", "\r", "&amp;", "&#x41;", "&#65;", "&#0;", "&apos;", "&lt", "&#x110000;", "&#\u0661;", "\u212a",
    "\u0131", "\u0130", "\u017f", "\u00a0", "\ufeff", "\x1c", "\x85", "\u2028", "\x00", "<!doctype html>", "alternate ",
]
HEADER_PIECES = [
    "<", ">", ";", ",", "rel", "REL", "=", "\"", "\\", "iqamah", "IQAMAH", " ", "\t", "https://a.example/f.json",
    "https://b.example/g.json", "title", "x", "*", "preload", "\u00a0", "\ufeff", "\x0c", "'", "anchor",
]


def random_link_header(rng: random.Random) -> str:
    """A Link header of one to three links, each nearly as RFC 8288 writes it, with a small change now and then."""
    links = []
    for _ in range(rng.randint(1, 3)):
        target = rng.choice(["https://a.example/f.json", "https://b.example/g.json", "/a.css", ""])
        params = ""
        for _ in range(rng.randint(0, 3)):
            name = rng.choice(["rel", "REL", "Rel", "title", "as", "rel*", "anchor"])
            value = rng.choice(["iqamah", "IQAMAH", '"iqamah"', '"alternate iqamah"', '"iqamah', "preload", '"a, b; c"',
                                '"x \\" y"', "'iqamah'", '"iqamah\u00a0x"', '"iqamah\tx"', "",
                                '"<https://b.example/g.json>; rel=iqamah"'])
            params += rng.choice(["; ", ";", " ; ", ";\t"]) + name + rng.choice(["=", " = ", " =", "= ", ""]) + value
        links.append(f"<{target}>{params}")
    text = rng.choice([", ", ",", " , "]).join(links)
    if rng.random() < 0.3:
        at = rng.randrange(len(text) + 1)
        text = text[:at] + rng.choice(HEADER_PIECES) + text[at:]
    if rng.random() < 0.2:
        at = rng.randrange(len(text))
        text = text[:at] + text[at + 1:]
    return text


def python_summary(data: bytes, now: str | None) -> dict:
    r = check_feed(data, now=now, draft=True)
    p = lambda x: [x.rule, x.path]  # noqa: E731
    return {
        "accepted": r.accepted, "version": r.version,
        "rejected": [r.rejected.rule, r.rejected.path] if r.rejected else None,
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


@unittest.skipUnless(REQUIRED or (shutil.which("node") and JS.exists()), "needs node and js/dist (npm run build --workspace js)")
class Differential(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not (shutil.which("node") and JS.exists()):
            raise AssertionError("OPENIQAMAH_REQUIRE_JS is set, but node or js/dist is missing: npm run build --workspace js")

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

    def test_same_feed_links_as_javascript(self) -> None:
        """The home page link (SPEC 4.1) is read by two hand-written parsers: any page must give both the same links."""
        rng = random.Random(20261208)
        link = '<link rel="iqamah" href="https://a.example/f.json">'
        inputs: list[tuple[str, str]] = [
            ("", ""), (link, ""), (f"<head>{link}</head>", ""), (f"<html><head><title>x</title>{link}", ""),
            (f"<head><script>{link}</script></head>", ""), (f"<body>{link}", ""), ("", "<https://a.example/f.json>; rel=iqamah"),
        ]
        for k in range(4000):
            html = "".join(rng.choice(HTML_PIECES) for _ in range(rng.randint(1, 4 if k % 2 else 14)))
            inputs.append((html, ""))
            inputs.append((html + link, ""))
            inputs.append((f"<head>{html}{link}</head>", ""))
            inputs.append((f"<head>{link}{html}{link.replace('a.example/f', 'b.example/g')}", ""))
        for _ in range(2000):
            inputs.append(("", "".join(rng.choice(HEADER_PIECES) for _ in range(rng.randint(1, 14)))))
        for _ in range(4000):
            inputs.append(("", random_link_header(rng)))
        inputs.append((link, random_link_header(rng)))
        script = NODE_LINKS % json.dumps((JS.parent / "fetch.js").as_uri())
        js = json.loads(subprocess.run(["node", "--input-type=module", "-e", script], input=json.dumps(inputs),
                                       capture_output=True, text=True, check=True).stdout)
        differ = [(html, header, feed_links(html, header), expected)
                  for (html, header), expected in zip(inputs, js, strict=True) if feed_links(html, header) != expected]
        self.assertEqual(differ[:5], [], f"{len(differ)} of {len(inputs)} inputs differ")
        # The inputs are worth comparing only if many of them have a link, and many have none.
        self.assertGreater(sum(1 for links in js if links), 2000)
        self.assertGreater(sum(1 for links in js if len(links) > 1), 200)
        self.assertGreater(sum(1 for links in js if not links), 2000)


if __name__ == "__main__":
    unittest.main()
