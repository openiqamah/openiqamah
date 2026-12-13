# Directory

[`site/directory.json`](../site/directory.json), served at https://openiqamah.org/directory.json, lists the websites
of masjids that publish an Open Iqamah feed. It lists websites, not feeds: an app finds each feed from the website as
[SPEC §4.1](../SPEC.md#41-finding-a-feed) says, so the feed it finds speaks for that masjid (§4.4). The directory never
copies a feed.

## Adding a website

Open a pull request that adds one line to `websites` in `site/directory.json`:

- the website's address alone, such as `https://masjid.example.org`: `https://`, no path and no trailing slash;
- in sorted order, so that pull requests rarely conflict.

Before you do, publish the feed (see [how to publish](https://openiqamah.org/publish/)) and check it with the
[validator](https://openiqamah.org/validator/).

When the pull request is opened, the `directory` workflow finds the feed of each website it adds and checks it, and
the result is posted on the pull request. A maintainer merges it when the feed is usable and the website is the
masjid's own.

## Afterwards

Each week the `directory` workflow checks every website again. When a website no longer leads to a usable feed, it is
listed in one issue, which the workflow keeps up to date and closes when every website passes. A feed that has ended,
with no date from today on, is not usable either. Nothing is removed automatically: a maintainer asks the masjid first.

## For apps

- Fetch `https://openiqamah.org/directory.json`; it sends `Access-Control-Allow-Origin: *`.
- For each website, find its feed (§4.1) and read it as you would any feed (§4.2, §4.3). Fetch them as SPEC §5.2
  says: the directory is a list of addresses someone else wrote.
- Being listed says the website led to a usable feed when it was added. It doesn't say anything about the masjid.

## Checking by hand

```bash
npm ci --ignore-scripts && npm run build --workspace js
```

```bash
node directory/check.mjs
```

It prints what it finds for every website, or with `--since <git revision>`, for those added since then.
