# Contributing

Masjids, app developers and vendors are all welcome. How changes are decided is in [GOVERNANCE.md](GOVERNANCE.md).

## Proposing a change

- **To the format** (a field, a rule, a limit): open an issue first, saying what a masjid or app can't do today. The
  change then goes into the next version's draft.
- **To the text, the site or the tools** without changing the format: open a pull request.
- **A security problem:** don't open an issue; see [SECURITY.md](SECURITY.md).

By contributing, you agree that your contribution is licensed under [Apache-2.0](LICENSE), like the rest of the
repository.

## The repository

| Path               | What it is                                                                     |
| ------------------ | ------------------------------------------------------------------------------ |
| `SPEC.md`          | The format, how to publish and read it, security and privacy.                  |
| `site/`            | Everything served at https://openiqamah.org, byte for byte. Nothing else is.   |
| `site/schema/`     | Released schemas only. CI freezes each one when it's listed in `SHA256SUMS`.    |
| `site/draft/`      | The schema of the next version while it's being written.                       |
| `site/examples/`   | Valid feeds, and in `invalid/` feeds that must be rejected.                    |
| `site/_headers`    | Response headers. Released schemas are cached as immutable.                    |
| `wrangler.toml`    | Tells Cloudflare Pages to publish `site/`, with no build step.                  |
| `conformance/`     | Test feeds for every rule, and the outcome each must have.                     |
| `docs/decisions/`  | Decision records: why the format is the way it is.                             |
| `js/`              | The reference implementation (npm `openiqamah`). Tags `js-<version>` publish it. |
| `python/`          | The Python library (PyPI `openiqamah`). Tags `py-<version>` publish it.         |
| `site/validator/`, `site/convert/`, `site/publish/` | The validator, the CSV converter and the publishing guide.   |
| `site/directory.json`, `directory/` | Websites of masjids with a feed, and the checker that finds and checks them.   |
| `site/lib/`        | The built library the tool pages load. Generated: don't edit it by hand.        |
| `test/site.mjs`    | Tests the site in a browser: on each pull request's preview, and after each deploy. |

To run the checks CI runs, install the locked tools without running their install scripts:

```bash
npm ci --ignore-scripts
```

```bash
npx ajv validate --spec=draft2020 --strict=true -s site/schema/0.1.json -d "site/examples/*.json"
```

After changing a schema, regenerate the reference implementation's validators, then build and test it:

```bash
npm run generate --workspace js
```

```bash
npm run build --workspace js && npm test --workspace js
```

After changing `js/`, update the copy the site loads, and commit it:

```bash
npm run site --workspace js
```

The Python library keeps copies of the schemas, the time zone list and `LICENSE` in `python/`; its tests fail until
they match. To test it, with `tzdata` installed (`pip install --require-hashes --no-deps -r python/test-requirements.txt`),
and after building `js/` so that it is compared with the reference implementation:

```bash
PYTHONPATH=python/src python -m unittest discover -s python/tests
```

To test the site in a browser, run the smoke test against a Cloudflare Pages preview (each pull request gets one). It
uses Chrome, or the browser at `CHROME_PATH`:

```bash
node test/site.mjs https://<preview>.openiqamah.pages.dev
```

## Working on the next version

- The draft schema lives at `site/draft/<version>.json`, with `$id` `https://openiqamah.org/draft/<version>.json`. It
  may change at any time until it's released.
- **Never add a draft to `site/schema/`.** Everything there is published at its permanent URL, and once its line is
  in `SHA256SUMS` CI won't let it change.
- The libraries read the draft only when asked to (`draft: true`, `draft=True`, `--draft`), so that a library
  release never reads a version that may still change. The conformance suite and the validator page read it.
- Every requirement (MUST, SHOULD) gets a rule ID in brackets, such as [`days-order`], and a row in SPEC Appendix A.
  A rule that can be checked on a document needs at least one case in [`conformance/`](conformance).
  `node conformance/lint.mjs` checks both.

## Releasing a version

A released schema never changes: CI fails if its line in `site/schema/SHA256SUMS` changes or disappears. In one pull
request:

1. Move the draft to `site/schema/<version>.json`, so that `site/draft/<version>.json` is gone. In the file, change
   `$id` to `https://openiqamah.org/schema/<version>.json`, remove "(draft)" from `title`, and remove the sentence
   about the draft from `description`. Once its line is in `SHA256SUMS` the file can't be changed, so read it once
   more first. `node conformance/lint.mjs` fails if a released schema still calls itself a draft.
2. From 1.0, also build its reader schema. In `site/schema/`, run
   `jq --arg v <version> -f reader.jq <version>.json > <version>-reader.json`.
3. For each new file, in `site/schema/`, run `sha256sum <file> >> SHA256SUMS`.
4. In `site/_headers`, add a block for each new file:

   ```
   /schema/<file>
     Cache-Control: public, max-age=31536000, immutable
   ```

5. Add a row to the table in [SPEC.md §7](SPEC.md#7-versioning). In `SPEC.md`, also update the status line at the
   top, the schema's URL at the start of §3, and the paragraph about the draft in §7. Update the status lines in
   `README.md` and `site/index.html`, and `CHANGELOG.md`.
6. Point the libraries at the released schema: move the version from `DRAFTS` to `SCHEMAS` in `js/src/check.ts`
   and `python/src/openiqamah/_check.py`, change its path to `site/schema/` in `js/scripts/generate.mjs` and
   `conformance/lint.mjs`, regenerate `js/src/generated` and `site/lib`, and copy the schema to
   `python/src/openiqamah/data/schema-<version>.json`.

After it merges, an editor tags the merge commit `v<version>` (tags starting with `v` are reserved for versions of the
format) and pushes the tag. Libraries have their own tags, from `main` only: `js-<version>` publishes `js/` to npm, and `py-<version>`
publishes `python/` to PyPI. The `live` workflow then checks that openiqamah.org serves the new schema unchanged.

Then create the GitHub release for the tag **as a draft**, attach the new schema files and `site/schema/SHA256SUMS`,
and only then publish it. Releases in this repository are immutable: once one is published, files can't be added to it.
