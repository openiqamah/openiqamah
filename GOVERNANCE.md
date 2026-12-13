# Governance

Open Iqamah is a format that masjids, apps and vendors depend on. This document says who decides changes to it and
how, so that anyone building on it can see how a decision was reached and take part.

## Editors

The editors maintain the spec, the schemas and the tools in this repository, and decide when a version is released.

- [@S-Mughal](https://github.com/S-Mughal)

New editors are added by the existing editors, from people who have contributed to the format. The aim is to have
editors from more than one organization before 1.0, so that no single vendor controls the format.

## How decisions are made

- **Lazy consensus.** A change is proposed in an issue or pull request. If no one raises an objection that stays
  unresolved for 7 days, the editors may merge it. Fixes that don't change the format (typos, wording, tooling) can be
  merged as soon as they are reviewed.
- **Objections** are resolved by discussion. If they can't be, the editors decide and record why in the pull request.
  A decision with lasting effect on the format is written up in [`docs/decisions/`](docs/decisions).
- **Vendor neutrality.** The format names no vendor, product or service as required, and an editor's employer gets no
  say that other implementers don't get.

## Releasing a version of the format

1. The draft is announced in [GitHub Discussions](https://github.com/openiqamah/openiqamah/discussions), with a
   comment period of at least 2 weeks.
2. Every objection raised in that period is resolved, or answered in the release pull request.
3. The release follows the checklist in [CONTRIBUTING.md](CONTRIBUTING.md#releasing-a-version). A released version
   never changes ([SPEC §7](SPEC.md#7-versioning)).

0.1 and 0.2 were released on 2026-12-07 and 2026-12-08, without a comment period. These steps apply from 0.3.

## Reaching 1.0

From 1.0, a feed keeps working across minor versions ([SPEC §7](SPEC.md#7-versioning)), so 1.0 is released only when:

- At least 2 independent producers and 2 independent consumers exchange real feeds.
- The [conformance suite](conformance) is passed by the reference validator and by at least one other implementation.
- A comment period has closed with no unresolved objections.
- Registration of the `iqamah.json` well-known URI has been requested from IANA.

## Changes to this document

Changes to this document follow the same process as changes to the format, with a 2-week comment period.
