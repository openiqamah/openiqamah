# openiqamah

Read and validate [Open Iqamah](https://openiqamah.org) feeds: the iqamah times a masjid publishes at
`/.well-known/iqamah.json`. This is the Python implementation of the
[specification](https://github.com/openiqamah/openiqamah/blob/main/SPEC.md). It passes the
[conformance suite](https://github.com/openiqamah/openiqamah/tree/main/conformance), and CI checks that it gives the
same results as the JavaScript reference implementation. It needs Python 3.11 or later. Its one dependency is
[`tzdata`](https://pypi.org/project/tzdata/), the IANA time zone data.

It reads versions 0.1 and 0.2.

> **Not on PyPI yet.** Until its first release is announced, install it from a clone of
> [the repository](https://github.com/openiqamah/openiqamah): `pip install ./python`. Don't install a package named
> `openiqamah` before then: it might not be this one.

## Command line

```bash
openiqamah validate https://masjid.example.org/.well-known/iqamah.json
```

```bash
python -m openiqamah validate feed.json --now 2026-12-10T12:00:00Z --json
```

It prints every problem with its rule ID from the spec. The exit status is 0 when the feed can be used as it is, 1
when it is rejected or items are dropped, and 2 for a usage error or a failed fetch. `--json` prints the same fields
as the JavaScript command. URLs are fetched with the protections in SPEC §5.2: HTTPS only, public addresses only, at
most 3 redirects, 1 MiB and 10 seconds.

## Library

```python
from datetime import datetime, timezone
from openiqamah import check_feed, congregations_on, jumuah_on, next_congregation

result = check_feed(data, now=datetime.now(timezone.utc))  # bytes as fetched, or a str
if not result.accepted:
    print(result.rejected)  # Problem(rule='days-order', path='/days/3/date', message='...')
else:
    result.dropped   # items not to show, such as an iqamah before its adhan
    result.warnings  # such as a feed that covers too few days
    result.feed      # the feed, without the dropped items

    congregations_on(result, "2026-12-11")  # every congregation that date, with its instant (an aware datetime)
    jumuah_on(result, "2026-12-25")         # JumuahStatus(status='held' | 'cancelled' | 'unknown' | 'not-friday', ...)
    next_congregation(result, datetime.now(timezone.utc))
```

`check_feed` follows SPEC §4.3 in order. It rejects a document that isn't UTF-8 I-JSON, isn't valid against its
version's schema, names an unknown time zone or a date that doesn't exist, or lists dates out of order. It drops
an iqamah before its adhan, Jumu'ah on a day that isn't a Friday, and a Friday that is both cancelled and scheduled.
It never raises for a bad document.

It reads every released version. In a document of 0.1 or 0.2, which allow them, it warns about control characters,
line breaks and bidirectional formatting characters in text (rule `text-chars`), and removes them from `feed`, so
that its strings are safe to show (SPEC §5.3). `plain_text` does the same to any string. The draft of the next version
(0.3) is read only with `draft=True`, or `--draft` on the command line: it may change until it is released.

Times resolve to instants with the spec's rule for clock changes: a time that doesn't exist moves later by the gap,
and one that happens twice is the first (`resolve_time`, which is `zoneinfo` with `fold=0`). A time from `24:00` is
on the next date. `masjid.timezone` is checked against the IANA release in `TZDB_VERSION`.

The schemas are checked by a small validator in the package, which knows exactly the JSON Schema keywords the
Open Iqamah schemas use and refuses any other, rather than ignore it.

### Fetching

```python
from openiqamah.fetch import fetch_feed

response = fetch_feed(url, etag=previous.headers.get("etag") if previous else None)
response.status, response.body, response.headers
```

`fetch_feed` refuses private, loopback, link-local and cloud metadata addresses, including IPv6 forms that carry
them, and connects to the address it checked. It ignores proxy settings, which would resolve the host after the
check. Keep fetching the URL you were given: `final_url` is where it was redirected, which you must not store in its
place (rule `poll-given-url`).

To find a masjid's feed from its website (SPEC §4.1), use `find_feed`. It tries `/.well-known/iqamah.json`, then the
one feed the home page links to with `rel="iqamah"`. A feed found this way speaks for that website (§4.4).

```python
from openiqamah.fetch import FetchError, NoFeedError, find_feed

try:
    found = find_feed("https://masjid.example.org")
    # Keep fetching found.url. Call find_feed again at least every 7 days, and when found.url answers 404 or 410
    # (rule find-recheck).
except NoFeedError:
    ...  # The website has no feed: stop using the one found before.
except FetchError:
    ...  # A fetch failed, which says nothing about the feed: keep what you have and try again later (find-failed).
```

`find_feed` goes on to the home page only when the well-known URL says that nothing is there: a 404, 410 or other
4xx answer (except 408 and 429), or a page instead of a JSON object. A server error, a timeout or a refused redirect
is a failed fetch.

A host name that is not ASCII is refused when Python's IDNA 2003 mapping could give another host than browsers
reach: write it in its ASCII form (`xn--...`) instead.

## License

[Apache-2.0](https://github.com/openiqamah/openiqamah/blob/main/LICENSE)
