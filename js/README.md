# openiqamah

Read and validate [Open Iqamah](https://openiqamah.org) feeds: the iqamah times a masjid publishes at
`/.well-known/iqamah.json`. This is the reference implementation of the
[specification](https://github.com/openiqamah/openiqamah/blob/main/SPEC.md), and passes its
[conformance suite](https://github.com/openiqamah/openiqamah/tree/main/conformance). It has no runtime dependencies,
and runs in browsers and in Node 22 or later.

It reads versions 0.1 and 0.2.

> **Not on npm yet.** Until its first release is announced, run it from a clone of
> [the repository](https://github.com/openiqamah/openiqamah): `npm ci --ignore-scripts`, then
> `npm run build --workspace js`, then `node js/dist/cli.js validate <file or URL>`. Don't install a package named
> `openiqamah` before then: it might not be this one.

## Command line

```bash
npx openiqamah validate https://masjid.example.org/.well-known/iqamah.json
```

```bash
npx openiqamah validate feed.json --now 2026-12-10T12:00:00Z --json
```

It prints every problem with its rule ID from the spec. The exit status is 0 when the feed can be used as it is, 1
when it is rejected or items are dropped, and 2 for a usage error or a failed fetch. URLs are fetched with the
protections in SPEC §5.2: HTTPS only, public addresses only, at most 3 redirects, 1 MiB and 10 seconds.

## Library

```js
import { checkFeed, congregationsOn, jumuahOn, nextCongregation } from 'openiqamah';

const result = checkFeed(bytes, { now: new Date() }); // bytes as fetched (Uint8Array), or a string
if (!result.accepted) {
  console.log(result.rejected); // { rule: 'days-order', path: '/days/3/date', message: '...' }
} else {
  result.dropped;  // items not to show, such as an iqamah before its adhan
  result.warnings; // such as a feed that covers too few days
  result.feed;     // the feed, without the dropped items

  congregationsOn(result, '2026-12-11'); // every congregation that date, with its instant (a Date)
  jumuahOn(result, '2026-12-25');        // { status: 'held' | 'cancelled' | 'unknown' | 'not-friday', ... }
  nextCongregation(result, new Date());
}
```

`checkFeed` follows SPEC §4.3 in order. It rejects a document that isn't UTF-8 I-JSON, isn't valid against its
version's schema, names an unknown time zone or a date that doesn't exist, or lists dates out of order. It drops
an iqamah before its adhan, Jumu'ah on a day that isn't a Friday, and a Friday that is both cancelled and scheduled.
It never throws for a bad document.

It reads every released version. In a document of 0.1 or 0.2, which allow them, it warns about control characters,
line breaks and bidirectional formatting characters in text (rule `text-chars`), and removes them from `feed`, so
that its strings are safe to show (SPEC §5.3). `plainText` does the same to any string. The draft of the next version
(0.3) is read only with `{ draft: true }`, or `--draft` on the command line: it may change until it is released.

Times resolve to instants with the spec's rule for clock changes: a time that doesn't exist moves later by the gap,
and one that happens twice is the first (`resolveTime`). A time from `24:00` is on the next date. Time zone offsets
come from the platform's time zone data, through `Intl`; `masjid.timezone` is checked against the IANA release in
`TZDB_VERSION`.

### Fetching (Node)

```js
import { fetchFeed } from 'openiqamah/fetch';

const { bytes, status, headers } = await fetchFeed(url, { etag: previous?.headers.etag });
```

`fetchFeed` refuses private, loopback, link-local and cloud metadata addresses, including IPv6 forms that carry
them, and connects to the address it checked. Keep fetching the URL you were given: `finalUrl` is where it was
redirected, which you must not store in its place (rule `poll-given-url`).

To find a masjid's feed from its website (SPEC §4.1), use `findFeed`. It tries `/.well-known/iqamah.json`, then the
one feed the home page links to with `rel="iqamah"`. A feed found this way speaks for that website (§4.4).

```js
import { findFeed, NoFeedError } from 'openiqamah/fetch';

try {
  const { url, via, bytes } = await findFeed('https://masjid.example.org');
  // Keep fetching `url`. Call findFeed again at least every 7 days, and when `url` answers 404 or 410 (find-recheck).
} catch (e) {
  if (e instanceof NoFeedError) {
    // The website has no feed: stop using the one found before.
  } else {
    // A fetch failed, which says nothing about the feed: keep what you have and try again later (find-failed).
  }
}
```

`findFeed` goes on to the home page only when the well-known URL says that nothing is there: a 404, 410 or other
4xx answer (except 408 and 429), or a page instead of a JSON object. A server error, a timeout or a refused redirect
is a failed fetch.

## License

[Apache-2.0](LICENSE)
