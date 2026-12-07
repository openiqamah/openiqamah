# Open Iqamah 0.1

**Status:** draft, released 2026-12-07. This version will not change: changes to the format come as new versions
(§7). Comments and changes are welcome as issues and pull requests.

## 1. Purpose

Adhan times are astronomy: any library can calculate them from a location and a calculation method. Iqamah times are
a decision each masjid makes, so only the masjid knows them. Today they live in many vendors' systems, on fliers and
in WhatsApp groups, and every app that wants them has to scrape or ask each one.

Open Iqamah is one small JSON file that a masjid publishes on its own website. Any app, website, TV screen or vendor
can read it, and any vendor can produce it.

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as described in RFC 2119 and RFC 8174.

## 2. Publishing a feed

### 2.1 Where

A masjid publishes its feed at this path on its own website:

```
https://<masjid website host>/.well-known/iqamah.json
```

The path follows RFC 8615. It will be registered with IANA when the spec reaches 1.0.

### 2.2 HTTP

- The feed MUST be served over HTTPS, as `application/json` in UTF-8.
- It SHOULD send `Access-Control-Allow-Origin: *`, so that websites and screens can read it from a browser.
- It SHOULD send `Cache-Control` with a `max-age` between 300 and 86400 seconds, and an `ETag` or `Last-Modified`.
- It MAY redirect, over HTTPS, to a feed hosted elsewhere, for example by the masjid's vendor. The redirect is the
  masjid delegating its feed (§5.2).
- The response body MUST NOT exceed 1 MiB (1,048,576 bytes).

## 3. The document

The document is a JSON object. `https://openiqamah.org/schema/0.1.json` (JSON Schema 2020-12) is the normative
definition of its shape; this section gives the meaning. Both examples, `https://openiqamah.org/examples/minimal.json`
and `https://openiqamah.org/examples/full.json`, are valid.

### 3.1 Top level

| Field         | Required | Meaning                                                        |
| ------------- | -------- | -------------------------------------------------------------- |
| `openiqamah`  | yes      | The spec version, `"0.1"`.                                     |
| `masjid`      | yes      | Who the feed is about (§3.2).                                  |
| `updatedAt`   | yes      | When the content last changed, RFC 3339 with an offset or `Z`. |
| `days`        | yes      | Daily prayers, 1 to 400 entries (§3.3).                        |
| `jumuah`      | no       | Friday prayers (§3.4).                                         |
| `special`     | no       | Eid, taraweeh and other one-off congregations (§3.5).          |
| `calculation` | no       | How the adhan times were calculated (§3.6).                    |

### 3.2 `masjid`

| Field                   | Required | Meaning                                                                   |
| ----------------------- | -------- | ------------------------------------------------------------------------- |
| `name`                  | yes      | The masjid's name.                                                        |
| `timezone`              | yes      | IANA time zone, such as `America/New_York`. Every time in the feed is in it. |
| `website`               | no       | The masjid's website, `https://` only.                                    |
| `address`               | no       | Street address on one line.                                               |
| `latitude`, `longitude` | no       | Decimal degrees (WGS 84).                                                 |

### 3.3 `days`

Each entry is one date and the prayers on it:

```json
{
  "date": "2026-12-11",
  "sunrise": "07:11",
  "fajr": { "adhan": "05:49", "iqamah": "06:15" },
  "dhuhr": { "adhan": "11:52", "iqamah": null },
  "note": "No Dhuhr congregation on Fridays; see Jumu'ah."
}
```

- `date` is `YYYY-MM-DD`. Entries MUST be in ascending date order, and a date MUST NOT appear twice.
- `fajr`, `dhuhr`, `asr`, `maghrib` and `isha` each hold an `iqamah` and an optional `adhan`.
- Every time is `HH:MM`, 24-hour, `00:00` to `23:59`: the wall-clock time on that date in `masjid.timezone`.
- `"iqamah": null` means the masjid holds no congregation for that prayer that day. A prayer left out means the
  feed does not say.
- When `adhan` is present, `iqamah` MUST NOT be earlier than it.
- A feed SHOULD cover at least the next 14 days, and 30 to 60 is better. It MAY include past days.
- `sunrise` and `note` are optional. `note` is plain text.

### 3.4 `jumuah`

| Field      | Required | Meaning                                              |
| ---------- | -------- | ---------------------------------------------------- |
| `khutbah`  | yes      | When the khutbah starts, `HH:MM`.                    |
| `iqamah`   | no       | When the prayer starts, `HH:MM`.                     |
| `date`     | no       | The Friday this entry is for. Without it, every Friday. |
| `khateeb`  | no       | Who gives the khutbah.                               |
| `language` | no       | The khutbah's language, as a BCP 47 tag (`en`, `ar`, `ur`). |
| `location` | no       | Where, when it is not the main prayer hall.          |
| `note`     | no       | Plain text.                                          |

Entries without a `date` are the regular weekly schedule. When any entry has a `date`, the entries with that date
replace the regular schedule for that Friday. A `date` that is not a Friday in `masjid.timezone` makes that entry
invalid, and consumers MUST ignore it.

### 3.5 `special`

| Field      | Required | Meaning                                          |
| ---------- | -------- | ------------------------------------------------ |
| `date`     | yes      | `YYYY-MM-DD`.                                    |
| `name`     | yes      | What it is, such as `Eid al-Fitr` or `Taraweeh`. |
| `times`    | yes      | One to ten congregation times, `HH:MM`.          |
| `location` | no       | Where.                                           |
| `note`     | no       | Plain text.                                      |

### 3.6 `calculation`

Informational only. It tells a consumer how the feed's adhan times were calculated, so it can calculate the same way
beyond the last date in `days`.

| Field    | Meaning                                                 |
| -------- | ------------------------------------------------------- |
| `method` | A common name, such as `ISNA`, `MWL` or `UmmAlQura`.    |
| `asr`    | `standard` (shadow 1×) or `hanafi` (shadow 2×).         |

### 3.7 Extensions and unknown fields

Any object MAY carry fields whose names start with `x-`. Consumers MUST ignore the ones they do not understand. Any
other field that the schema of the feed's version does not define makes the document invalid, so checking a feed
against its schema catches a misspelling such as `iqama` rather than silently dropping it. From 1.0, consumers read
with a reader schema instead, which ignores fields it does not define, so that they can read later minor versions
(§4, §7).

### 3.8 Text

Every string is plain text. Producers MUST NOT put markup in it; consumers MUST display it as text (§5.3).

## 4. Consuming a feed

- Validate the whole document against a schema for its `openiqamah` version: before 1.0, that version's schema;
  from 1.0, the reader schema of the newest version you support with the same major number (§7). If you have no
  such schema, reject the feed. If the document is invalid, use none of it and keep the last valid copy.
- Treat an `iqamah` earlier than its `adhan` as an error for that prayer and do not show it.
- Fetch no more often than `Cache-Control` allows, and send `If-None-Match` or `If-Modified-Since`.

## 5. Security considerations

### 5.1 Integrity

A wrong Fajr time sends a congregation to the masjid at the wrong time, so integrity matters more than secrecy:
everything in a feed is public. Consumers SHOULD keep the previous copy of each feed and hold a new one for a person
to review, instead of applying it, when an iqamah moves by more than 60 minutes or when `masjid.name` or
`masjid.timezone` changes.

### 5.2 Who a feed speaks for

A feed speaks for the host it was found on: the host in the `/.well-known/` URL, even when that URL redirects. Control
of the masjid's website is the proof of ownership, as with `security.txt` and domain validation. A consumer that lets
someone link a feed to a masjid SHOULD check that the feed's host is that masjid's own website.

### 5.3 Fetching and displaying

- A consumer that fetches a URL given to it by a user MUST guard against server-side request forgery: HTTPS only;
  resolve the host and refuse private, loopback, link-local and cloud metadata addresses; check again after each
  redirect; follow at most 3 redirects; cap the size at 1 MiB and the time at 10 seconds.
- Strings are untrusted input. Escape them for the place they are shown. A consumer that exports CSV MUST escape
  cells that begin with `=`, `+`, `-` or `@`.

## 6. Privacy considerations

- A feed is about a masjid, never about the people who attend it. Producers MUST NOT add data about attendees.
- Producers SHOULD name a khateeb only if the khateeb agrees to be named publicly.
- Fetching a feed reveals the fetcher's IP address to the feed's host. An app SHOULD fetch feeds from its own server
  and serve its users from there, rather than have each user's device fetch the masjid's host.

## 7. Versioning

`openiqamah` holds the version. Each version's schema is published at `https://openiqamah.org/schema/<version>.json`.
Each version has a release date, a schema and a text:

| Version | Released   | Schema                                   | Text                                                                    |
| ------- | ---------- | ---------------------------------------- | ----------------------------------------------------------------------- |
| 0.1     | 2026-12-07 | `https://openiqamah.org/schema/0.1.json` | [tag `v0.1`](https://github.com/openiqamah/openiqamah/blob/v0.1/SPEC.md) |

- A released version never changes. Its schema stays published at its URL, byte for byte, and its text stays at its
  tag. Producers and consumers can pin a version and keep working.
- Any change to the format, before 1.0 too, is released as a new version with its own schema. Older versions stay
  published.
- Before 1.0, a new version may change the format in any way, and a consumer reads only the versions it supports.
- From 1.0, a version is `major.minor`, and a consumer keeps reading a feed that moves to a later minor version:
  - A minor version (1.1, 1.2) only adds optional fields that a consumer can ignore without misreading the rest of
    the feed. Every existing field keeps exactly its rules and meaning: no new allowed values (such as a third
    `calculation.asr`), no higher limits, no looser patterns.
  - Anything else needs a new major version (2.0): a new required field, any change to an existing field, or a field
    that a consumer must not ignore, such as one that cancels a prayer.
  - Each version also has a reader schema, at `https://openiqamah.org/schema/<version>-reader.json`. It is the
    version's schema, except that `openiqamah` accepts any version with the same major number and objects may carry
    fields it does not define. `https://openiqamah.org/schema/reader.jq` builds it. Consumers validate with it (§4);
    producers check their feed against the version's own schema.
- A producer SHOULD declare the oldest version its feed is valid in, so that consumers that have not upgraded can
  still read it.

## 8. Mapping from SalahAPI 1.0

[SalahAPI](https://github.com/salahapi/salahapi-specification) publishes daily times as CSV. Its columns map as
follows:

| Open Iqamah                        | SalahAPI 1.0                                  |
| ---------------------------------- | --------------------------------------------- |
| `days[].date`                      | `day`                                         |
| `days[].sunrise`                   | `sunrise`                                     |
| `days[].<prayer>.adhan`            | `<prayer>_athan` (seconds dropped)            |
| `days[].<prayer>.iqamah`           | `<prayer>_iqama` (seconds dropped)            |
| `masjid.timezone`                  | `location.timezone`                           |
| `masjid.latitude`, `.longitude`    | `location.latitude`, `location.longitude`     |
| `calculation.method`               | `calculationMethod.name`                      |
| `calculation.asr`                  | `calculationMethod.asrCalculationMethod`      |
| `jumuah[]`                         | `calculationMethod.jumuahRules` (rules, no khateeb or date) |

## 9. Not in 0.1

Planned for later versions, in roughly this order:

- Push: a masjid's website or vendor sends updates to a consumer, with a key scoped to that one masjid.
- Iqamah rules, such as "10 minutes after adhan", alongside explicit times.
- More than one congregation for the same prayer.
- Times after midnight (Isha in summer at high latitudes).
- Cancelling Jumu'ah on a given Friday.
- The Hijri date as the masjid announces it.
- Signed feeds.
