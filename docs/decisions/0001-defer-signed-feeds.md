# 0001. Defer signed feeds

- **Status:** accepted
- **Date:** 2026-12-07
- **Applies to:** 0.2 and later versions, until a later decision replaces this one

## Context

A feed is trusted because of where it is found: the masjid's own website, at `/.well-known/iqamah.json` or through a
link on its home page (SPEC §4.4). That works as long as the website is the masjid's, and the feed is fetched from
it. It leaves two gaps:

- **Copies.** A consumer that reads a feed from somewhere else, such as a mirror, a cache, an aggregator or a
  directory of feeds, has to trust that copy. Nothing in the feed shows that the masjid published it.
- **Lapsed domains.** When a masjid's domain lapses and someone else registers it, that person controls the feed, and
  consumers can't tell. Changing `masjid.name` or `masjid.timezone`, or moving a time by over an hour, is held for
  review (SPEC §5.1), but small changes are not.

A signature by a key the masjid holds would close both: the feed would be checkable wherever it came from, and a new
domain owner wouldn't have the key.

## Decision

0.2 does not define signed feeds. They are listed in SPEC §9 for a later version.

## Why

- **Deferring costs nothing.** A signature can be a separate, detached file next to the feed, such as
  `/.well-known/iqamah.json.sig`. The feed's format doesn't change, so signing can arrive in a minor version without
  breaking anyone, before or after 1.0.
- **Keys are the hard part, not signatures.** A masjid has to keep a key, often through a volunteer who leaves, and
  consumers need a way to learn the right key the first time and when it changes. A scheme that gets this wrong
  locks masjids out of their own feeds. Choosing one deserves its own comment period, with vendors who would run it.
- **The gaps are small today.** Consumers fetch feeds from the masjid's host. The directory on openiqamah.org
  lists masjid websites rather than copying their feeds. Lapsed domains are partly covered by the review rule.

## What would make us revisit it

- Consumers start reading feeds from copies (mirrors, aggregators, caches shared between apps) rather than from the
  masjid's host.
- A lapsed domain is used to publish false times.
- A vendor offers to run key management for the masjids it hosts, and wants a standard way to do it.

## Options for when we do

- A detached JSON Web Signature (RFC 7515) over the exact bytes of the feed, with the key published at
  `/.well-known/iqamah-keys.json` and pinned by consumers on first use.
- Minisign or Sigstore-style signatures, which have simpler tooling but less support in the languages consumers use.
- Signatures only on the directory's records of each feed, which covers copies but not lapsed domains.
