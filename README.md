# Open Iqamah

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/openiqamah/openiqamah/badge)](https://scorecard.dev/viewer/?uri=github.com/openiqamah/openiqamah)

An open format for masjid iqamah times: one JSON file a masjid publishes on its own website, which any app, website,
TV screen or vendor can read.

Adhan times can be calculated anywhere. Iqamah times can't: each masjid decides them. Open Iqamah gives every masjid
one place to publish them, and every app one way to read them, whichever vendor or process the masjid uses.

**Status:** 0.2, released 2026-12-08. Released versions never change; expect new versions before 1.0, each at
its own permanent URL ([versioning](SPEC.md#7-versioning)). The 0.2 text is at
[tag `v0.2`](https://github.com/openiqamah/openiqamah/blob/v0.2/SPEC.md), and 0.1's at
[tag `v0.1`](https://github.com/openiqamah/openiqamah/blob/v0.1/SPEC.md). [SPEC.md](SPEC.md) here is the draft of 0.3.

## For a masjid's website volunteer

Put a file at `https://<your website>/.well-known/iqamah.json` that looks like this:

```json
{
  "openiqamah": "0.1",
  "masjid": { "name": "Example Masjid", "timezone": "America/New_York" },
  "updatedAt": "2026-12-07T15:00:00Z",
  "days": [
    {
      "date": "2026-12-07",
      "fajr": { "iqamah": "06:15" },
      "dhuhr": { "iqamah": "13:15" },
      "asr": { "iqamah": "15:15" },
      "maghrib": { "iqamah": "16:37" },
      "isha": { "iqamah": "20:00" }
    }
  ]
}
```

Cover the next 30 to 60 days, use 24-hour times in your masjid's time zone, and serve it over HTTPS. That's it.
To make the file from a spreadsheet of times, use the [converter](https://openiqamah.org/convert/); to serve it from
your host, see [how to publish](https://openiqamah.org/publish/); to check it, use the
[validator](https://openiqamah.org/validator/).
[`site/examples/full.json`](site/examples/full.json) shows the fields of 0.1, including Jumu'ah, special prayers and
adhan times. [`conformance/cases/0.2/full.json`](conformance/cases/0.2/full.json) adds what 0.2 added: more than one
congregation for a prayer, a Friday with no Jumu'ah, and times after midnight.

## Contents

- [`SPEC.md`](SPEC.md): the format, how to publish and read it, security and privacy.
- [`site/schema/0.2.json`](site/schema/0.2.json): JSON Schema to validate a feed, published at
  `https://openiqamah.org/schema/0.2.json`. Earlier versions' schemas are beside it, at their own URLs.
- [`site/examples/`](site/examples): valid feeds, and in `site/examples/invalid/` feeds that must be rejected.
- [`conformance/`](conformance): test feeds for every rule, and the result an implementation must reach.
- [`directory/`](directory): how a masjid's website is added to the directory at `https://openiqamah.org/directory.json`.
- [`js/`](js): the reference implementation, a TypeScript library and command line with no runtime dependencies
  (npm package `openiqamah`).
- [`python/`](python): the same library and command line for Python 3.11 or later (PyPI package `openiqamah`).
- [`docs/decisions/`](docs/decisions): why the format is the way it is, where that isn't obvious.
- [`CHANGELOG.md`](CHANGELOG.md): what changed in each version.

Check a feed in your browser with the [validator](https://openiqamah.org/validator/), or against the schema of the
version it declares, here 0.2:

```bash
curl -fsSO https://openiqamah.org/schema/0.2.json
```

```bash
npx --yes ajv-cli@5.0.0 validate --spec=draft2020 -s 0.2.json -d your-feed.json
```

A schema checks the shape only. The validator, and the libraries in `js/` and `python/`, also check what a schema
can't: real dates, the order of days, time zone names and the rest of [SPEC §4.3](SPEC.md#43-checking-a-document).

## Contributing

Open an issue to discuss a change to the format, or a pull request to fix the text. Vendors and masjids are
especially welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), how decisions are made in [GOVERNANCE.md](GOVERNANCE.md),
and how to report a security problem in [SECURITY.md](SECURITY.md). Everyone taking part follows the
[code of conduct](CODE_OF_CONDUCT.md).

## License

[Apache-2.0](LICENSE), for the spec, the schema and the examples.
