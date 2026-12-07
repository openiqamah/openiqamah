# Changelog

Versions of the format. Each released version's schema stays at its URL, unchanged ([SPEC §7](SPEC.md#7-versioning)).

## Unreleased: 0.2 (draft)

### Repository and site

- Only `site/` is published at openiqamah.org. `/SPEC.md`, `/README.md` and `/LICENSE` redirect to GitHub.
- Released schemas are served with `Cache-Control: immutable`, and the site sends HSTS and a Content Security Policy.
- The `live` workflow checks after each deploy, and weekly, that every released schema is served unchanged.
- CI tools are installed from a lockfile; Dependabot and OpenSSF Scorecard watch the supply chain.
- Added GOVERNANCE, CONTRIBUTING, SECURITY and CODE_OF_CONDUCT.

## 0.1: 2026-12-07

First draft: daily iqamah and adhan times, Jumu'ah, special prayers, publishing at `/.well-known/iqamah.json`,
and rules for reading feeds safely.
Schema: https://openiqamah.org/schema/0.1.json.
