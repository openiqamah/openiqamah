# Open Iqamah

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/openiqamah/openiqamah/badge)](https://scorecard.dev/viewer/?uri=github.com/openiqamah/openiqamah)

An open format for masjid iqamah times: one JSON file a masjid publishes on its own website, which any app, website,
TV screen or vendor can read.

Adhan times can be calculated anywhere. Iqamah times can't: each masjid decides them. Open Iqamah gives every masjid
one place to publish them, and every app one way to read them, whichever vendor or process the masjid uses.

**Status:** draft 0.1, released 2026-12-07. 0.1 will not change; expect new versions before 1.0, each at
its own permanent URL ([versioning](SPEC.md#7-versioning)).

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
[`site/examples/full.json`](site/examples/full.json) shows every field, including Jumu'ah, special prayers and adhan times.

## Contents

- [`SPEC.md`](SPEC.md): the format, how to publish and read it, security and privacy.
- [`site/schema/0.1.json`](site/schema/0.1.json): JSON Schema to validate a feed, published at
  `https://openiqamah.org/schema/0.1.json`.
- [`site/examples/`](site/examples): valid feeds, and in `site/examples/invalid/` feeds that must be rejected.

Check a feed with:

```bash
curl -fsSO https://openiqamah.org/schema/0.1.json
```

```bash
npx --yes ajv-cli@5.0.0 validate --spec=draft2020 -s 0.1.json -d your-feed.json
```

## Contributing

Open an issue to discuss a change to the format, or a pull request to fix the text. Vendors and masjids are
especially welcome.

### Releasing a version

A released schema never changes: CI fails if its line in `site/schema/SHA256SUMS` changes or disappears. To release one:

1. Add `site/schema/<version>.json`. From 1.0, also build its reader schema: in `site/schema/`, run
   `jq --arg v <version> -f reader.jq <version>.json > <version>-reader.json`. Then, for each new file, run
   `sha256sum <file> >> SHA256SUMS`.
2. Add a row to the table in [SPEC.md §7](SPEC.md#7-versioning), and update the status lines in `SPEC.md`, this
   README and `site/index.html`. In `site/_headers`, mark each new file as immutable.
3. After merging, tag the merge commit `v<version>` and push the tag.

## License

[Apache-2.0](LICENSE), for the spec, the schema and the examples.
