# Open Iqamah 0.2

**Status:** 0.2, released 2026-12-08. A released version never changes (§7): this text is kept at
[tag `v0.2`](https://github.com/openiqamah/openiqamah/blob/v0.2/SPEC.md), and later versions are drafted here. Comments
are welcome in [Discussions](https://github.com/openiqamah/openiqamah/discussions), issues and pull requests.

## 1. Purpose

Adhan times are astronomy: any library can calculate them from a location and a calculation method. Iqamah times are
a decision each masjid makes, so only the masjid knows them. Today they live in many vendors' systems, on fliers and
in WhatsApp groups, and every app that wants them has to scrape or ask each one.

Open Iqamah is one small JSON file that a masjid publishes on its own website. Any app, website, TV screen or vendor
can read it, and any vendor can produce it.

### 1.1 Conventions

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as described in RFC 2119 and RFC 8174.

Each requirement has an ID in brackets, such as [`days-order`], so that validators, test suites and bug reports can
name it. Appendix A lists them all. The [conformance suite](conformance) has test feeds for every rule that can be
checked on a document, with the result a consumer must reach.

## 2. Publishing a feed

### 2.1 Where

A masjid publishes its feed at this path on its own website:

```
https://<masjid website host>/.well-known/iqamah.json
```

- [`well-known`] A masjid's website SHOULD serve its feed at this path, or redirect from it to the feed (§2.2). A
  website that can't serve this path, as on many hosted website builders, links to its feed from its home page
  instead (§2.2).

The path follows RFC 8615. It will be registered with IANA when the spec reaches 1.0.

### 2.2 A feed hosted elsewhere

A masjid whose times are kept by a vendor can point to the vendor's copy of its feed, in either of two ways. Either
way, the masjid is saying that this feed speaks for it (§4.4):

- **A redirect** from its `/.well-known/iqamah.json` to the feed.
- **A link on its home page** (`https://<host>/`), as an element in the HTML `<head>`:

  ```html
  <link rel="iqamah" href="https://vendor.example/feeds/123.json">
  ```

  or as an HTTP header on the home page's response:

  ```
  Link: <https://vendor.example/feeds/123.json>; rel="iqamah"
  ```

- [`redirect-https`] A redirect MUST be to an `https://` URL.
- [`home-link`] A home page link MUST be an absolute `https://` URL. A home page MUST NOT link to more than one feed;
  consumers ignore all of its links if it does.

To stop using a vendor, the masjid changes or removes the redirect or the link. Consumers follow the change at their
next check (§4.1, §4.2). A website at a path on a shared host, such as a page on a social network, has no home page
of its own and can't link to a feed this way.

### 2.3 HTTP

- [`https`] The feed MUST be served over HTTPS.
- [`media-type`] It MUST be served as `application/json`.
- [`cors`] It SHOULD send `Access-Control-Allow-Origin: *`, so that websites and screens can read it from a browser.
- [`caching`] It SHOULD send `Cache-Control` with a `max-age` between 300 and 86400 seconds, and an `ETag` or
  `Last-Modified`.
- [`size-limit`] The response body MUST NOT exceed 1 MiB (1,048,576 bytes), measured after removing any content
  encoding such as gzip.

### 2.4 Change notifications

A feed MAY advertise a [WebSub](https://www.w3.org/TR/websub/) hub, so that a consumer can learn of a change soon after
it happens instead of at its next fetch. It sends two `Link` headers with the feed:

```
Link: <https://hub.example/>; rel="hub"
Link: <https://masjid.example.org/.well-known/iqamah.json>; rel="self"
```

- [`websub-publish`] A feed that advertises a hub MUST notify the hub each time its content changes.

What a consumer may do with a notification is in §4.6.

## 3. The document

The document is a JSON object. `https://openiqamah.org/schema/0.2.json` (JSON Schema 2020-12) is the normative
definition of its shape; this section gives the meaning.

### 3.1 JSON

- [`json-utf8`] The document MUST be UTF-8, without a byte order mark.
- [`json-ijson`] The document MUST be I-JSON (RFC 7493). In particular, no object may have two members with the same
  name: JSON parsers disagree about which one wins, so two apps would show different times from one feed.

### 3.2 Top level

| Field         | Required | Meaning                                                        |
| ------------- | -------- | -------------------------------------------------------------- |
| `openiqamah`  | yes      | The spec version, `"0.2"`.                                     |
| `masjid`      | yes      | Who the feed is about (§3.3).                                  |
| `updatedAt`   | yes      | When the content last changed, RFC 3339 with an offset or `Z`. |
| `days`        | yes      | Daily prayers, 1 to 400 entries (§3.5).                        |
| `jumuah`      | no       | Friday prayers, up to 200 entries (§3.6).                      |
| `special`     | no       | Eid, taraweeh and other one-off congregations (§3.7).          |
| `calculation` | no       | How the adhan times were calculated (§3.8).                    |

### 3.3 `masjid`

| Field                   | Required | Meaning                                                                   |
| ----------------------- | -------- | ------------------------------------------------------------------------- |
| `name`                  | yes      | The masjid's name.                                                        |
| `timezone`              | yes      | IANA time zone, such as `America/New_York`. Every time in the feed is in it. |
| `website`               | no       | The masjid's own website, `https://` only. Consumers check the feed against it (§4.4). |
| `address`               | no       | Street address on one line.                                               |
| `latitude`, `longitude` | no       | Decimal degrees (WGS 84).                                                 |

- [`timezone-known`] `timezone` MUST be the name of a time zone or link in the IANA time zone database, spelled
  exactly as there, including case.

### 3.4 Dates and times

- A date is `YYYY-MM-DD`. [`date-exists`] Every date MUST exist: the schema alone accepts `2026-02-30`.
- A time is `HH:MM`, 24-hour, from `00:00` to `23:59`: the wall-clock time in `masjid.timezone` on the date of its
  entry.
- **Times after midnight.** In `maghrib` and `isha` (with their `additional` congregations) and in `special.times`, a
  time may also be from `24:00` to `29:59`. Such a time still belongs to its entry's date, and is the time `HH − 24`
  on the next date: `"isha": { "iqamah": "24:15" }` on `2026-06-21` is at 00:15 on 22 June. Other fields only take
  `00:00` to `23:59`.
- [`late-times-written`] A producer MUST write an evening time after midnight from `24:00` to `29:59`. Written
  `00:15`, it would be 00:15 at the start of its date, almost a day early. A validator warns about a `maghrib` or
  `isha` time earlier than `12:00`.
- **Comparing times** of one entry, such as an iqamah with its adhan, uses minutes from the start of the entry's date:
  `HH × 60 + MM`, so `24:15` is later than `23:50`.
- [`local-time`] A consumer that turns a time into an instant MUST do it this way, for every version of the format.
  Take the wall-clock time on its date (the next date for `24:00` and later) in `masjid.timezone`.
  - If that time does not exist, because clocks went forward, move it later by the length of the gap. On a day when
    clocks go from 02:00 to 03:00, `02:30` is 03:30.
  - If it happens twice, because clocks went back, use the first.
  - This is what `java.time.ZonedDateTime.of`, Python's `zoneinfo` with `fold=0`, and JavaScript's Temporal with
    `disambiguation: "compatible"` do.

### 3.5 `days`

Each entry is one date and the prayers on it:

```json
{
  "date": "2026-12-11",
  "sunrise": "07:11",
  "fajr": { "adhan": "05:49", "iqamah": "06:15" },
  "dhuhr": {
    "adhan": "11:52",
    "iqamah": "12:30",
    "additional": [{ "iqamah": "13:30", "location": "Youth hall" }]
  },
  "isha": { "adhan": "17:52", "iqamah": "20:00" },
  "note": "Second Dhuhr congregation for the school."
}
```

- [`days-order`] Entries MUST be in ascending date order, and a date MUST NOT appear twice.
- `fajr`, `dhuhr`, `asr`, `maghrib` and `isha` each hold an `iqamah` and an optional `adhan`.
- `"iqamah": null` means the masjid holds no congregation for that prayer that day. A prayer left out means the
  feed does not say.
- `additional` lists up to 5 more congregations for the same prayer, each with an `iqamah` and an optional `location`
  and `note`. `iqamah` is the main congregation: an app that shows one time per prayer shows it. A prayer with
  `"iqamah": null` has no `additional`.
- [`iqamah-after-adhan`] When `adhan` is present, `iqamah` and every `additional` iqamah MUST NOT be earlier than it.
- [`days-coverage`] A feed SHOULD cover at least the next 14 days, and 30 to 60 is better. It MAY include past days.
- [`days-rolling`] A producer that adds days as time passes MUST remove past days first, so that `days` never goes
  over 400 entries and the feed never becomes invalid.
- `sunrise` and `note` are optional. `note` is plain text.

### 3.6 `jumuah`

| Field      | Required | Meaning                                              |
| ---------- | -------- | ---------------------------------------------------- |
| `khutbah`  | yes      | When the khutbah starts, `HH:MM`; or `null`, for no Jumu'ah on `date`. |
| `iqamah`   | no       | When the prayer starts, `HH:MM`.                     |
| `date`     | no       | The Friday this entry is for. Without it, every Friday. |
| `khateeb`  | no       | Who gives the khutbah.                               |
| `language` | no       | The khutbah's language, as a BCP 47 tag (`en`, `ar`, `ur`). |
| `location` | no       | Where, when it is not the main prayer hall.          |
| `note`     | no       | Plain text.                                          |

Entries without a `date` are the regular weekly schedule. When any entry has a `date`, the entries with that date
replace the regular schedule for that Friday.

- [`jumuah-friday`] A `date` MUST be a Friday. A consumer ignores an entry whose date is not.
- An entry with `"khutbah": null` means the masjid holds no Jumu'ah on its `date`, for example
  `{ "date": "2026-12-25", "khutbah": null, "note": "Jumu'ah at the convention center this week." }`. It has a
  `date`, and no `iqamah`, `khateeb`, `language` or `location`.
- [`jumuah-cancel-alone`] An entry with `"khutbah": null` MUST be the only entry for its date. If it is not, a
  consumer ignores every entry for that date and does not show the regular schedule for it either: the feed
  contradicts itself about that Friday.

### 3.7 `special`

| Field      | Required | Meaning                                          |
| ---------- | -------- | ------------------------------------------------ |
| `date`     | yes      | `YYYY-MM-DD`.                                    |
| `name`     | yes      | What it is, such as `Eid al-Fitr` or `Taraweeh`. |
| `times`    | yes      | One to ten congregation times, `HH:MM`, up to `29:59` (§3.4). |
| `location` | no       | Where.                                           |
| `note`     | no       | Plain text.                                      |

### 3.8 `calculation`

Informational only. It tells a consumer how the feed's adhan times were calculated, so it can calculate the same way
beyond the last date in `days`.

| Field    | Meaning                                                 |
| -------- | ------------------------------------------------------- |
| `method` | A common name, such as `ISNA`, `MWL` or `UmmAlQura`.    |
| `asr`    | `standard` (shadow 1×) or `hanafi` (shadow 2×).         |

### 3.9 Extensions and unknown fields

Any object MAY carry fields whose names start with `x-`. [`extensions-ignore`] Consumers MUST ignore the ones they do
not understand. Any other field that the schema of the feed's version does not define makes the document invalid, so
checking a feed against its schema catches a misspelling such as `iqama` rather than silently dropping it. From 1.0,
consumers read with a reader schema instead, which ignores fields it does not define, so that they can read later
minor versions (§4.3, §7).

### 3.10 Text

[`plain-text`] Every string is plain text. Producers MUST NOT put markup in it. Consumers display it as text (§5.3).

## 4. Consuming a feed

### 4.1 Finding a feed

To find the feed of a masjid whose website is on a given host:

1. Fetch `https://<host>/.well-known/iqamah.json`, following redirects. If it returns a feed, that is the feed.
2. Otherwise, fetch `https://<host>/` and look for a feed link (§2.2): a `Link` header with `rel="iqamah"`, or a
   `<link>` element whose `rel` includes `iqamah`. If there is exactly one, fetch its target.

- [`find-order`] Consumers SHOULD try the well-known URL first. When both lead to a feed, the well-known URL wins.
- [`home-link-recheck`] A consumer that found a feed through a home page link MUST check the home page again at least
  every 7 days. If the link has changed, it follows the new one; if it is gone, it stops using the feed.

### 4.2 Fetching

- [`poll-given-url`] Keep fetching the URL you were given or found: the well-known URL, or the target of the home page
  link. Do not replace it with a redirect's target, even after a permanent redirect (301 or 308). Consumers MUST NOT
  store redirect targets in its place: the redirect is how the masjid delegates its feed, and how it takes it back.
- [`poll-rate`] Consumers SHOULD NOT fetch more often than `Cache-Control` allows, and SHOULD send `If-None-Match` or
  `If-Modified-Since`.
- Fetching follows the rules in §5.2.

### 4.3 Checking a document

A consumer checks a document in this order. A check that fails at steps 1 to 3 rejects the document: the consumer
uses none of it. Step 4 drops one item and keeps the rest. Step 5 only warns.

1. **Parse**: [`size-limit`], [`json-utf8`], [`json-ijson`].
2. **Schema**: [`schema-valid`] The document MUST be valid against a schema for its `openiqamah` version: before 1.0,
   that version's schema; from 1.0, the reader schema of the newest version the consumer supports with the same
   major number (§7). A consumer with no such schema rejects the document.
3. **The whole document**: [`timezone-known`], [`date-exists`], [`days-order`].
4. **Items**:
   - [`iqamah-after-adhan`]: when `iqamah` is earlier than `adhan`, drop the prayer; when an `additional` iqamah is,
     drop that congregation.
   - [`jumuah-friday`]: drop the entry.
   - [`jumuah-cancel-alone`]: drop every entry for that date.

   A consumer does not show a dropped item, and does not check it further.
5. **Warnings**: [`late-times-written`], and, given the current time, [`feed-ended`] or [`days-coverage`] (§4.5).

[`reject-keep-last`] A consumer that rejects a document MUST NOT use any of it, and SHOULD keep using the last
document it accepted from that URL, for the dates it covers.

### 4.4 Which host a feed speaks for

A feed speaks for the host it was found from (§4.1): the host of the well-known URL, even when that URL redirects, or
the host whose home page links to it. Control of the masjid's website is the proof that the feed is the masjid's, as
with `security.txt` and domain validation.

- [`verify-host`] A consumer that lets someone link a feed to a masjid SHOULD check that the feed was found from that
  masjid's own website. When the feed has `masjid.website`, that is the website to check.
- [`unverified-host`] A feed that a consumer was given directly, such as a URL on a vendor's host, and that it could
  not find from the masjid's website, is unverified. Consumers SHOULD show an unverified feed as coming from its host
  ("times from vendor.example"), not as the masjid's own.

### 4.5 Dates covered and stale feeds

"Today" is the current date in `masjid.timezone`, not in UTC or in the user's time zone.

- [`no-extrapolation`] Consumers MUST NOT show iqamah times for a date that `days` does not have, for example by
  repeating the last week. They MAY show calculated adhan times, labeled as calculated.
- [`feed-ended`] When `days` has no entry for today or later, the feed has ended. Consumers SHOULD say so rather than
  show nothing. A validator warns about it, and otherwise about a feed whose last date is less than 13 days after
  today ([`days-coverage`]).
- [`fetch-failing`] Separately, when fetching a feed has failed for more than 24 hours, consumers SHOULD show when it
  last succeeded.

### 4.6 Change notifications

A consumer MAY subscribe to a feed's WebSub hub (§2.4), with the `self` URL as the topic.

- [`websub-refetch`] A notification MUST only make the consumer fetch the feed again, from the URL it fetches it from
  (§4.2). Consumers MUST NOT use content that the hub delivers.
- [`websub-rate`] Consumers MUST NOT fetch a feed because of notifications more than once every 5 minutes.
- [`websub-poll`] Consumers MUST keep fetching the feed as if there were no hub (§4.2): a hub can fail without
  anyone noticing.
- Requests to the hub follow §5.2.

## 5. Security considerations

### 5.1 Integrity

A wrong Fajr time sends a congregation to the masjid at the wrong time, so integrity matters more than secrecy:
everything in a feed is public.

- [`review-large-change`] Consumers SHOULD keep the previous copy of each feed and hold a new one for a person to
  review, instead of applying it, when an iqamah moves by more than 60 minutes (§3.4, comparing times) or when
  `masjid.name` or `masjid.timezone` changes.
- Whoever controls a masjid's website controls its feed (§4.4). If the masjid's domain lapses and someone else
  registers it, they control the feed too. The review rule above catches the most likely changes. Signed feeds, which
  would not depend on the domain, are not in 0.2 (§9).

### 5.2 Fetching

- [`ssrf`] A consumer that fetches a URL given to it by a user, or found in a feed, a home page or a `Link` header,
  MUST guard against server-side request forgery:
  - HTTPS only.
  - Resolve the host, refuse private, loopback, link-local and cloud metadata addresses, and connect to the address
    that was checked.
  - Check again after each redirect, and follow at most 3 redirects.
  - Cap the size at 1 MiB after decoding, and the time at 10 seconds.

### 5.3 Displaying

- [`display-text`] Strings are untrusted input. Consumers MUST display them as text, escaped for the place they are
  shown.
- [`csv-escape`] A consumer that exports CSV MUST escape cells that begin with `=`, `+`, `-` or `@`.

## 6. Privacy considerations

- [`no-attendee-data`] A feed is about a masjid, never about the people who attend it. Producers MUST NOT add data
  about attendees.
- [`khateeb-consent`] Producers SHOULD name a khateeb only if the khateeb agrees to be named publicly.
- [`fetch-from-server`] Fetching a feed reveals the fetcher's IP address to the feed's host. An app SHOULD fetch feeds
  from its own server and serve its users from there, rather than have each user's device fetch the masjid's host.

## 7. Versioning

`openiqamah` holds the version. Each version's schema is published at `https://openiqamah.org/schema/<version>.json`.
Each version has a release date, a schema and a text:

| Version | Released   | Schema                                   | Text                                                                    |
| ------- | ---------- | ---------------------------------------- | ----------------------------------------------------------------------- |
| 0.1     | 2026-12-07 | `https://openiqamah.org/schema/0.1.json` | [tag `v0.1`](https://github.com/openiqamah/openiqamah/blob/v0.1/SPEC.md) |
| 0.2     | 2026-12-08 | `https://openiqamah.org/schema/0.2.json` | [tag `v0.2`](https://github.com/openiqamah/openiqamah/blob/v0.2/SPEC.md) |

Every 0.1 feed that is I-JSON (§3.1) is a valid 0.2 feed, with the same meaning, once its `openiqamah` is changed to
`"0.2"`.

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
    fields it does not define. `https://openiqamah.org/schema/reader.jq` builds it. Consumers validate with it (§4.3);
    producers check their feed against the version's own schema.
- [`oldest-version`] A producer SHOULD declare the oldest version its feed is valid in, so that consumers that have
  not upgraded can still read it. A feed that uses nothing new in 0.2 declares `"0.1"`.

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

A SalahAPI time after midnight for Maghrib or Isha maps to `24:00` to `29:59` (§3.4).

## 9. Not in 0.2

Planned for later versions, in roughly this order:

- Iqamah rules, such as "10 minutes after adhan", alongside explicit times.
- The Hijri date as the masjid announces it.
- Signed feeds, so that a feed can be checked without trusting the host it came from. Why they are not in 0.2 is in
  [`docs/decisions/0001-defer-signed-feeds.md`](docs/decisions/0001-defer-signed-feeds.md).
- Finding a feed from a domain through DNS, for masjids with no website.
- Pushing changes with a key scoped to one masjid, beyond the notifications in §2.4.

## Appendix A. Rules

"Document" rules can be checked on a feed alone, and a validator reports them; the conformance suite has a case for
each, with the outcome: the document is rejected, an item is dropped, or a warning is given (§4.3). `local-time` is
checked through the instants a time resolves to.

| Rule                  | Section | Applies to | Outcome |
| --------------------- | ------- | ---------- | ------- |
| `well-known`          | 2.1     | producer   |         |
| `redirect-https`      | 2.2     | producer   |         |
| `home-link`           | 2.2     | producer   |         |
| `https`               | 2.3     | producer   |         |
| `media-type`          | 2.3     | producer   |         |
| `cors`                | 2.3     | producer   |         |
| `caching`             | 2.3     | producer   |         |
| `size-limit`          | 2.3     | document   | reject  |
| `websub-publish`      | 2.4     | producer   |         |
| `json-utf8`           | 3.1     | document   | reject  |
| `json-ijson`          | 3.1     | document   | reject  |
| `timezone-known`      | 3.3     | document   | reject  |
| `date-exists`         | 3.4     | document   | reject  |
| `late-times-written`  | 3.4     | document   | warn    |
| `local-time`          | 3.4     | document   | instants |
| `days-order`          | 3.5     | document   | reject  |
| `iqamah-after-adhan`  | 3.5     | document   | drop    |
| `days-coverage`       | 3.5     | document   | warn    |
| `days-rolling`        | 3.5     | producer   |         |
| `jumuah-friday`       | 3.6     | document   | drop    |
| `jumuah-cancel-alone` | 3.6     | document   | drop    |
| `extensions-ignore`   | 3.9     | consumer   |         |
| `plain-text`          | 3.10    | producer   |         |
| `find-order`          | 4.1     | consumer   |         |
| `home-link-recheck`   | 4.1     | consumer   |         |
| `poll-given-url`      | 4.2     | consumer   |         |
| `poll-rate`           | 4.2     | consumer   |         |
| `schema-valid`        | 4.3     | document   | reject  |
| `reject-keep-last`    | 4.3     | consumer   |         |
| `verify-host`         | 4.4     | consumer   |         |
| `unverified-host`     | 4.4     | consumer   |         |
| `no-extrapolation`    | 4.5     | consumer   |         |
| `feed-ended`          | 4.5     | document   | warn    |
| `fetch-failing`       | 4.5     | consumer   |         |
| `websub-refetch`      | 4.6     | consumer   |         |
| `websub-rate`         | 4.6     | consumer   |         |
| `websub-poll`         | 4.6     | consumer   |         |
| `review-large-change` | 5.1     | consumer   |         |
| `ssrf`                | 5.2     | consumer   |         |
| `display-text`        | 5.3     | consumer   |         |
| `csv-escape`          | 5.3     | consumer   |         |
| `no-attendee-data`    | 6       | producer   |         |
| `khateeb-consent`     | 6       | producer   |         |
| `fetch-from-server`   | 6       | consumer   |         |
| `oldest-version`      | 7       | producer   |         |
