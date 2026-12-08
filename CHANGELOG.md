# Changelog

Versions of the format. Each released version's schema stays at its URL, unchanged ([SPEC §7](SPEC.md#7-versioning)).

## Unreleased: 0.3 (draft)

Fixes to how 0.2 is specified. Every document a consumer accepts as 0.1 or 0.2 is valid as 0.3, with the same
meaning, once it declares `"0.3"`, with three exceptions: a string with a character that 0.3 forbids; a
`masjid.website` with a space, a user name or password, or no host; and an `updatedAt` without seconds or with a
number out of range.

### Format

- Text is one line of plain text: no control characters, line breaks, or bidirectional embeddings, overrides and
  isolates. The schema checks every string it defines. Direction marks (U+200E, U+200F, U+061C) are allowed.
- `masjid.website` can't contain spaces or those characters, and must have a host and no user name or password.
- `updatedAt` must have seconds, and its numbers must be in range. It is only for showing: consumers must not use it
  to choose between documents or to judge whether a feed is stale.
- `masjid.timezone` accepts every name of the time zone database. The schemas of 0.1 and 0.2 refuse ten: `CST6CDT`,
  `EST5EDT`, `GB-Eire`, `GMT+0`, `GMT-0`, `GMT0`, `MST7MDT`, `NZ-CHAT`, `PST8PDT` and `W-SU`. The text now names the
  list of names a consumer accepts, and advises producers against names newer than 2 years.
- The regular Jumu'ah applies from the first date in `days` to the last, not on every Friday for ever. A dated entry
  applies on its date wherever it falls. `dhuhr` on a Friday is a Dhuhr congregation held as well as Jumu'ah.
- I-JSON is made exact: noncharacters are not allowed, numbers must be finite as doubles, and arrays and objects nest
  at most 64 deep. Implementations that read RFC 7493 differently could otherwise disagree about one feed.
- The schema's patterns compile in RE2 (Go) and PCRE (PHP) as well as in JavaScript and Python.
- The text gives the length limits, counted in code points, and says that `additional` is never an empty list.

### Consumers

- Finding a feed (§4.1) is exact. The well-known URL returns a feed when it answers 200 with a JSON object. Only an
  answer that says nothing is there (404, 410, another 4xx except 408 and 429, or a page) leads to the home page: a
  server error or a timeout is a failed fetch, and must not move a masjid's feed to another URL.
- How feed links are read from a home page is specified: `Link` headers as RFC 8288 says, and `link` elements that
  an HTML parser puts in the `head`, never text in a script, a comment, an attribute or the body. The same target
  twice counts once. A home page may be up to 4 MiB.
- A consumer looks for the feed again at least every 7 days, from the well-known URL, and at once when its URL
  answers 404 or 410. If the website no longer has a feed, the consumer stops using the old one.
- The website a feed is checked against is the one the consumer already has for the masjid. `masjid.website` in the
  feed is only a hint: a feed can't name the website that proves it.
- Consumers must read every earlier version, so that a producer can declare the oldest version its feed is valid in.
  A consumer of 1.x also reads 0.x.
- The checks that 0.2 added (a byte order mark, I-JSON, a time zone's exact spelling, a date that exists) apply to
  documents of 0.1 as well, and the text now says so (§7.1). 0.2 claimed that every I-JSON 0.1 feed was valid 0.2,
  which these checks made untrue. From 1.0, no check reaches back to an earlier version.
- A home page that redirects: the feed link is read from the final response only, and the feed speaks for the host
  the consumer started from.
- Before showing text from any version, consumers replace runs of tabs and line breaks with a space and remove the
  other characters 0.3 forbids, and should isolate each string from the text around it. Documents of 0.1 and 0.2
  can contain them, and a validator warns about them. A producer that follows 0.3 still declares the oldest version
  its feed is valid in, so consumers must not rely on the declared version to keep these characters out.
- CSV export: clean the string, then put an apostrophe before `=`, `+`, `-` or `@`, then quote the cell.
- Polling: a `max-age` below 300 is read as 300 and above 86400 as 86400; with none, fetch hourly; fetch a feed
  that is shown at least every 24 hours.
- WebSub: a notification may be acted on before `max-age` has passed; one that comes within 5 minutes of the last is
  deferred, not dropped; subscribe with a secret and verify signatures.
- Fetching: the addresses to refuse are listed, every address a name resolves to is checked, a URL with a user name
  or password is refused, and the 10 seconds cover the whole fetch.
- A feed has not ended while a time of its last day, written from `24:00`, is still to come.

### Conformance suite

- A case can say which Jumu'ah is shown on given Fridays (`jumuah`).
- 21 new cases: times after midnight on the nights the clocks change, a gap that starts at midnight, `NaN`, a
  duplicate name written with an escape, a trailing line break in a note, February 29 in a common year, a Jumu'ah
  dated February 30, a version written as a number, lengths counted in code points, an iqamah equal to its adhan, a
  dropped prayer with additional congregations, the regular and dated Jumu'ah, and the new website, `updatedAt` and
  time zone rules.

## 0.2, released 2026-12-08

Every 0.1 feed that is I-JSON is a valid 0.2 feed, with the same meaning, once it declares `"0.2"`.

### Format

- Maghrib, Isha and special prayers can be after midnight, written `24:00` to `29:59` on the evening's date.
- A rule for clock changes: a time that doesn't exist moves later by the gap; one that happens twice is the first.
- `additional`: up to 5 more congregations for a daily prayer.
- `"khutbah": null` on a dated Jumu'ah entry: no Jumu'ah that Friday. Up to 200 Jumu'ah entries.
- A masjid can link to a feed hosted elsewhere from its home page, with `rel="iqamah"`. Consumers keep fetching the
  URL they found, so the masjid can move or revoke the feed, and say when a feed isn't verified.
- Optional WebSub notifications, used only as a signal to fetch again.
- Feeds must be I-JSON (no duplicate names), UTF-8 without a byte order mark, and use real dates and IANA time zone
  names.
- When a feed has ended, or covers too few days, judged by today's date in the masjid's time zone.
- Every requirement has a rule ID, listed in Appendix A, with a conformance suite in `conformance/`.
- Signed feeds are deferred: `docs/decisions/0001-defer-signed-feeds.md`.

### Repository and site

- Only `site/` is published at openiqamah.org. `/SPEC.md`, `/README.md` and `/LICENSE` redirect to GitHub.
- Released schemas are served with `Cache-Control: immutable`, and the site sends HSTS and a Content Security Policy.
- The `live` workflow checks after each deploy, and weekly, that every released schema is served unchanged.
- CI tools are installed from a lockfile; Dependabot and OpenSSF Scorecard watch the supply chain.
- Added GOVERNANCE, CONTRIBUTING, SECURITY and CODE_OF_CONDUCT.
- A reference implementation in `js/` (npm `openiqamah`): checks feeds as SPEC §4.3 says, resolves times to
  instants, fetches URLs safely, and passes the conformance suite in CI.
- Tools on openiqamah.org, running in the browser with the reference implementation: a validator (`/validator/`),
  a converter from SalahAPI CSV (`/convert/`), and a guide to publishing on common hosts (`/publish/`). They load
  scripts from the site only, with Trusted Types enforced, and are tested in a browser on every preview and deploy.
- A directory of masjid websites with a feed, at `/directory.json`, added to by pull request. CI finds and checks
  the feed of each website added, and checks every website weekly. The library gains `findFeed` (SPEC §4.1).
- A Python library in `python/` (PyPI `openiqamah`), with the same checks, helpers, safe fetching and command line
  as the reference implementation. It passes the conformance suite, and CI compares its results with the reference
  implementation's on every case and on variations of them.

## 0.1: 2026-12-07

First draft: daily iqamah and adhan times, Jumu'ah, special prayers, publishing at `/.well-known/iqamah.json`,
and rules for reading feeds safely.
Schema: https://openiqamah.org/schema/0.1.json.
