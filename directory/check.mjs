// Checks site/directory.json, and finds and checks the feed of each website in it.
//   node directory/check.mjs [--since <git revision>] [--json <file>] [--markdown <file>] [--now <time>]
// --since checks only the websites added since that revision, for a pull request; otherwise all of them.
// Exit status: 1 when the file itself has problems, or with --since when an added website has no usable feed;
// otherwise 0, even when listed feeds fail (the weekly check reports those in an issue instead).
// A feed that has ended, with no date from today on, is not usable.
// Needs the built library: npm run build --workspace js.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isIP } from 'node:net';
import { checkFeed } from '../js/dist/index.js';
import { findFeed } from '../js/dist/fetch.js';
import { isMain, readResults, render } from './render.mjs';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const FILE = 'site/directory.json';

/** Problems with the file itself: its shape, and each website written as an https origin, sorted, once. */
export function lint(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { problems: [`${FILE} is not JSON: ${e.message}`], websites: [] };
  }
  const problems = [];
  const keys = Object.keys(data ?? {}).sort().join();
  if (typeof data !== 'object' || Array.isArray(data) || keys !== 'description,websites') {
    problems.push(`${FILE} must be an object with exactly "description" and "websites".`);
  } else if (typeof data.description !== 'string') problems.push('"description" must be text.');
  const websites = Array.isArray(data?.websites) ? data.websites : [];
  if (!Array.isArray(data?.websites)) problems.push('"websites" must be an array.');
  websites.forEach((w, i) => {
    let url;
    try {
      url = new URL(w);
    } catch {
      return problems.push(`Entry ${i + 1} is not a URL: ${String(w)}`);
    }
    // A host name with a dot at the end is the same website as without it: it would be listed twice.
    if (typeof w !== 'string' || url.protocol !== 'https:' || url.origin !== w || url.port || isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') || url.hostname.endsWith('.')) {
      problems.push(`Entry ${i + 1} must be a website's address alone, like https://masjid.example.org: ${String(w)}`);
    }
    if (i > 0 && !(websites[i - 1] < w)) problems.push(`Entry ${i + 1} must come after entry ${i}: keep the list sorted, each website once.`);
  });
  return { problems, websites: websites.filter((w) => typeof w === 'string') };
}

/** Finds and checks one website's feed. */
export async function checkWebsite(website, now, options = {}) {
  let found;
  try {
    found = await findFeed(website, options);
  } catch (e) {
    return { website, ok: false, error: e.message, problems: [] };
  }
  const result = checkFeed(found.bytes, { now });
  const outcome = !result.accepted ? 'reject' : result.dropped.length ? 'drop' : result.warnings.length ? 'warn' : 'accept';
  const problems = [];
  // The feed should speak for this website (SPEC §4.4). First in the list, which is cut to 10: the feed's author
  // decides how many problems of its own it has, and must not be able to push this one out.
  const own = result.feed?.masjid.website;
  if (own && URL.parse(own)?.hostname !== new URL(website).hostname) {
    problems.push({ rule: 'verify-host', path: '/masjid/website', message: `The feed says the masjid's website is ${own}.` });
  }
  // A feed with no date from today on has no times for anyone: listed as failing, and kept in the list too.
  const ended = result.warnings.filter((w) => w.rule === 'feed-ended');
  const others = result.warnings.filter((w) => w.rule !== 'feed-ended');
  problems.push(...ended, ...(result.rejected ? [result.rejected] : []), ...result.dropped, ...others);
  return {
    website, ok: result.accepted && !ended.length, via: found.via, feed: found.url, outcome, ended: ended.length > 0,
    problems: problems.slice(0, 10),
  };
}

async function main(args) {
  const option = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const since = option('--since');
  const now = new Date(option('--now') ?? Date.now());
  const { problems: lintProblems, websites } = lint(readFileSync(join(repo, FILE), 'utf8'));

  let toCheck = websites;
  if (since !== undefined) {
    let before = [];
    try {
      before = lint(execFileSync('git', ['show', `${since}:${FILE}`], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).websites;
    } catch {
      // The file is new.
    }
    toCheck = websites.filter((w) => !before.includes(w));
  }

  // A few at a time, to be gentle with shared hosts.
  const results = [];
  for (let i = 0; i < toCheck.length; i += 4) {
    results.push(...(await Promise.all(toCheck.slice(i, i + 4).map((w) => checkWebsite(w, now)))));
  }
  const output = {
    format: 'openiqamah-directory-results/1', mode: since === undefined ? 'all' : 'new', checked: now.toISOString(),
    lint: lintProblems, results,
  };
  if (option('--json')) writeFileSync(option('--json'), `${JSON.stringify(output, null, 2)}\n`);
  const markdown = `### Directory: ${since === undefined ? 'every website' : 'websites added'}\n\n${render(readResults(output))}`;
  if (option('--markdown')) appendFileSync(option('--markdown'), markdown);
  else process.stdout.write(markdown);
  const failed = lintProblems.length > 0 || (since !== undefined && results.some((r) => !r.ok));
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
