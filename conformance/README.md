# Conformance suite

Test feeds for every rule in [SPEC.md](../SPEC.md) that can be checked on a document, and the result an
implementation must reach for each. If you write a validator, a library or an app that reads Open Iqamah feeds, run
it on these cases.

## Files

- [`manifest.json`](manifest.json): the cases. Its shape is in [`manifest.schema.json`](manifest.schema.json).
- [`cases/<version>/`](cases): the feeds. Cases for 0.1 also use the published examples in
  [`site/examples/`](../site/examples).
- [`timezones.txt`](timezones.txt): the zone and link names in the IANA time zone database, release `2026f`, as
  `manifest.json` records. `Factory`, which stands for "no time zone set", is left out. Check `masjid.timezone`
  against this list, not your platform's: browsers, operating systems and language runtimes ship different releases
  and spellings.

## Running a case

For each case in `manifest.json`:

1. Read `file` (relative to `manifest.json`) as **bytes**. Don't decode it first: some cases test the bytes. If the
   case has `pad`, append spaces until the document is `pad` bytes long.
2. Check it as SPEC §4.3 says, in order, against the schema of the case's `version`: `site/schema/<version>.json` for
   a released version, `site/draft/<version>.json` for the draft. If the case has `now`, use it as the current time
   for `feed-ended` and `days-coverage`; otherwise skip those two.
3. Compare with the case:

   | `outcome` | Passes when                                                                   |
   | --------- | ----------------------------------------------------------------------------- |
   | `reject`  | The document is rejected, and the first rule that fails is `rule`.            |
   | `drop`    | The document is used, the items dropped are exactly the pointers in `drop`, and there are no warnings. |
   | `warn`    | The document is used, nothing is dropped, there is at least one warning, and every warning is for `rule`. |
   | `accept`  | The document is used, with nothing dropped and no warnings.                   |

4. If the case has `instants`, resolve each time (a JSON Pointer into the document) to an instant as SPEC §3.4 says,
   and compare it with the expected UTC instant.
5. If the case has `jumuah`, find the Jumu'ah that is shown on each Friday it names, as SPEC §3.6 says, after any
   items were dropped. Compare the khutbah times, in the document's order, with the list. An empty list means that
   none is shown: the feed does not cover that Friday, cancels its Jumu'ah, or contradicts itself about it.

`rule` names the rule the case is about, from SPEC Appendix A. For a `reject` case, it is the rule that rejects the
document. A rule that rejects at an earlier step (SPEC §4.3) wins.

A conforming implementation reads every earlier version (SPEC §7, `read-older`), with the checks of SPEC §7.1. Each
case that isn't `reject` also has the same outcome with its `openiqamah` changed to any later version, except the
`text-chars` cases: 0.3 forbids the text they warn about.

## Traps the cases catch

- **Time zones and "today".** `0.2/coverage-today-local`: it's already the next day in UTC, but not in the masjid's
  time zone.
- **Clock changes.** `0.2/dst-gap` and `0.2/dst-overlap`: a time that doesn't exist, and one that happens twice.
  `0.2/dst-gap-at-midnight`: in Cairo the hour that doesn't exist starts at midnight.
- **Times after midnight.** `0.2/late-isha`: `24:15` is on the next date. `0.2/late-after-dst-gap` and
  `0.2/late-after-dst-overlap`: `27:30` is 03:30 on the next date's clock, not three and a half hours after its
  midnight, which is an hour off on the night the clocks change. In 2026 that night is in Ramadan.
- **Python regular expressions.** `0.2/trailing-newline`: in Python's `re`, `$` also matches before a final newline,
  so `re.search("^...$", "06:15\n")` succeeds. JSON Schema patterns are ECMA-262, where it doesn't. The
  `jsonschema` package uses `re.search`, and accepts this case unless patterns are anchored with `\Z`.
- **Time zone names.** `0.2/timezone-link`: `US/Eastern` is a real name (a link), but Debian and Ubuntu leave links
  out of their time zone data unless `tzdata-legacy` is installed. In Python, depend on the `tzdata` package.
- **JSON parsers.** `0.2/duplicate-key`, `0.2/lone-surrogate` and `0.2/noncharacter`: most parsers accept all three
  silently. `0.3/duplicate-key-escaped`: the same name written two ways. `0.2/nan`: Python's `json` reads `NaN`.
  `0.3/nested-64` and `0.3/nested-65`: parsers limit nesting at different depths, or not at all.
- **Lengths.** `0.3/name-200-astral` and `0.3/name-201-astral`: a length is counted in code points. JavaScript's
  `length` and Java's `length()` count UTF-16 units, and would refuse the first.
- **Jumu'ah.** `0.2/jumuah-regular-range` and `0.2/jumuah-dated-replaces`: which entries apply on which Friday.
  `0.2/jumuah-cancel-with-others`: after two entries are dropped, the regular schedule is still not shown.
- **Earlier versions.** `0.1/date-february-30`, `0.1/timezone-case` and `0.1/duplicate-key`: 0.1's text allows them,
  but the checks reach back (SPEC §7.1).
- **Text.** `0.3/text-bidi-override`: a right-to-left override can make a name read as another. `0.3/text-marks`:
  the direction marks Arabic and Urdu text needs are allowed. `0.3/text-trailing-newline`: the trap above, in a
  note.

## Adding a case

Each case tests one rule. Add the feed under `cases/<version>/<name>.json`, add its entry to `manifest.json` with
`id` `<version>/<name>`, and run:

```bash
npm ci --ignore-scripts
```

```bash
node conformance/lint.mjs
```

The lint checks that the manifest matches SPEC.md (every rule ID it names, and a case for every document rule), that
every case file is listed, that each case's schema outcome is right, that every case still reads as each later
version, and that the schemas accept the time zone names. It does not check the semantic rules: an implementation
does that. CI runs every case through the reference
implementation in [`js/`](../js), and through the Python library in [`python/`](../python).
