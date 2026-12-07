# Security

## Reporting a problem

Report it privately through GitHub's form:
<https://github.com/openiqamah/openiqamah/security/advisories/new>. Only the maintainers can read it. Please don't
open a public issue.

We aim to acknowledge a report within 7 days, and to agree with you when it's published.

## What's in scope

- The format itself ([SPEC.md](SPEC.md)): a rule that, followed as written, lets one party harm another. For example,
  a way to make a consumer fetch an internal address, or to show a masjid's times under another masjid's name.
- The schemas and examples at https://openiqamah.org.
- The site and the tools in this repository.

Problems in a particular app, website or vendor that uses Open Iqamah should go to its maintainers.

## How released schemas are protected

Consumers pin a version's schema URL, so a released schema never changes ([SPEC §7](SPEC.md#7-versioning)):

- CI fails if a line in `site/schema/SHA256SUMS` changes or disappears, or if the site configuration could redirect,
  shadow or re-cache `/schema/`.
- After each deploy, and weekly, the `live` workflow fetches every released schema from openiqamah.org and checks its
  SHA-256 against `SHA256SUMS`.
- `main` and the version tags (`v*`) are protected by rulesets: changes to `main` go through a reviewed pull request,
  and version tags are protected against being moved or deleted.
