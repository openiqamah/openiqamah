# Changelog

Versions of the format. Each released version's schema stays at its URL, unchanged ([SPEC §7](SPEC.md#7-versioning)).

## Unreleased: 0.3 (draft)

Fixes to how 0.2 is specified. Every document a consumer accepts as 0.1 or 0.2 is valid as 0.3, with the same
meaning, once it declares `"0.3"`, unless a string has a character that 0.3 forbids or `masjid.website` has a space.

### Format

- Text is one line of plain text: no control characters, line breaks, or bidirectional embeddings, overrides and
  isolates. The schema checks every string it defines. Direction marks (U+200E, U+200F, U+061C) are allowed.
- `masjid.website` can't contain spaces or those characters.
- I-JSON is made exact: noncharacters are not allowed, numbers must be finite as doubles, and arrays and objects nest
  at most 64 deep. Implementations that read RFC 7493 differently could otherwise disagree about one feed.

### Consumers

- Consumers must read every earlier version, so that a producer can declare the oldest version its feed is valid in.
- The checks that 0.2 added (a byte order mark, I-JSON, a time zone's exact spelling, a date that exists) apply to
  documents of 0.1 as well, and the text now says so (§7.1). 0.2 claimed that every I-JSON 0.1 feed was valid 0.2,
  which these checks made untrue. From 1.0, no check reaches back to an earlier version.
- A home page that redirects: the feed link is read from the final response only, and the feed speaks for the host
  the consumer started from.
- Before showing text from any version, consumers remove the characters 0.3 forbids, and should isolate each string
  from the text around it. Documents of 0.1 and 0.2 can contain them, and a validator warns about them.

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
