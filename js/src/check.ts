// Checks a document as SPEC §4.3 says, in order: parse, schema, the whole document, items, warnings.

import { JsonError, decodeUtf8, parseIJson } from './json.js';
import { validate as validate01 } from './generated/schema-0.1.js';
import { validate as validate02 } from './generated/schema-0.2.js';
import { validate as validate03 } from './generated/schema-0.3.js';
import { TIMEZONES } from './generated/timezones.js';
import { addDays, dateIn, isRealDate, minutes, weekday } from './time.js';
import { PRAYERS } from './types.js';
import type { CheckResult, Feed, Prayer, Problem, SchemaValidator } from './types.js';

/** The largest document allowed, in bytes (rule size-limit). */
export const MAX_BYTES = 1_048_576;

/** The schema of each released version. A consumer reads them all (rule read-older). */
export const SCHEMAS: Readonly<Record<string, SchemaValidator>> = { '0.1': validate01, '0.2': validate02 };

/** The schema of the next version's draft, read only with `draft: true`. It may change until it is released. */
export const DRAFTS: Readonly<Record<string, SchemaValidator>> = { '0.3': validate03 };

export interface CheckOptions {
  /** The current time. Given, the feed's coverage is checked too (rules feed-ended and days-coverage). */
  now?: Date | string;
  /** Also read documents of the draft version (DRAFTS), to test them. Don't publish a feed that needs this. */
  draft?: boolean;
}

/** The characters SPEC §3.10 forbids in text (rule text-chars): controls, line breaks and bidirectional formatting. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
const UNSAFE_OTHERS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/**
 * A string as it may be shown (rule display-controls): each run of tabs and line breaks becomes one space, and the
 * other characters that SPEC §3.10 forbids are removed. Documents of 0.1 and 0.2 can have them.
 */
export function plainText(text: string): string {
  return text.replace(BREAKS, ' ').replace(UNSAFE_OTHERS, '');
}

const own = (map: Readonly<Record<string, SchemaValidator>>, key: string) => (Object.hasOwn(map, key) ? map[key] : undefined);

/**
 * A value from the document as JSON in printable ASCII, for a message: what Python's json.dumps writes. JSON.stringify
 * alone leaves bidirectional overrides and C1 controls as they are, and a message is shown to a person.
 */
const quoted = (value: unknown): string =>
  JSON.stringify(value ?? null).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const FRIDAY = 5;
const NOON = 12 * 60;

class Rejected extends Error {
  constructor(readonly problem: Problem) {
    super(problem.message);
  }
}
const reject = (rule: string, path: string, message: string): never => {
  throw new Rejected({ rule, path, message });
};

function readDocument(input: Uint8Array | string): unknown {
  const size = typeof input === 'string' ? new TextEncoder().encode(input).length : input.length;
  if (size > MAX_BYTES) reject('size-limit', '', `The document is ${size} bytes; the limit is ${MAX_BYTES}.`);
  try {
    if (typeof input !== 'string') return parseIJson(decodeUtf8(input));
    if (input.startsWith('﻿')) reject('json-utf8', '', 'The document starts with a byte order mark.');
    return parseIJson(input);
  } catch (e) {
    if (e instanceof JsonError) return reject(e.rule, '', e.message);
    throw e;
  }
}

/** Checks a document: bytes as fetched, or a string. Never throws for a bad document: see `rejected`. */
export function checkFeed(input: Uint8Array | string, options: CheckOptions = {}): CheckResult {
  const result: CheckResult = { accepted: false, schemaErrors: [], dropped: [], warnings: [], unknownJumuahDates: [] };
  try {
    const document = readDocument(input);
    const version = (document as { openiqamah?: unknown } | null)?.openiqamah;
    if (typeof version === 'string') result.version = version;
    // Object.hasOwn: a version such as "constructor" must not find a property of every object.
    const validate = typeof version !== 'string' ? undefined : own(SCHEMAS, version) ?? (options.draft ? own(DRAFTS, version) : undefined);
    if (!validate) {
      const draft = typeof version === 'string' && own(DRAFTS, version) !== undefined;
      reject('schema-valid', '/openiqamah', draft
        ? `${version} is a draft, not released: it may still change.`
        : `No schema for version ${quoted(version)}.`);
    }
    else if (!validate(document)) {
      result.schemaErrors = (validate.errors ?? []).map((e) => ({
        rule: 'schema-valid',
        path: e.instancePath,
        message: `${e.instancePath ? '' : 'The document '}${e.message ?? 'is invalid'}`,
      }));
      reject('schema-valid', result.schemaErrors[0]?.path ?? '', result.schemaErrors[0]?.message ?? 'Invalid.');
    }
    checkWhole(document as Feed);
    const feed = structuredClone(document) as Feed;
    // Before checkItems, which removes items from arrays: the paths are still the document's.
    const text = checkText(feed);
    checkItems(feed, result);
    // A dropped item is not checked further (SPEC §4.3), so it gets no warning either.
    const inDropped = (path: string) => result.dropped.some((d) => path === d.path || path.startsWith(`${d.path}/`));
    result.warnings.push(...text.filter((w) => !inDropped(w.path)));
    if (options.now !== undefined) checkCoverage(feed, new Date(options.now), result);
    result.accepted = true;
    result.feed = feed;
  } catch (e) {
    if (!(e instanceof Rejected)) throw e;
    result.rejected = e.problem;
  }
  return result;
}

function checkWhole(feed: Feed): void {
  if (!TIMEZONES.has(feed.masjid.timezone)) {
    reject('timezone-known', '/masjid/timezone', `${feed.masjid.timezone} is not in the IANA time zone database.`);
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: feed.masjid.timezone });
  } catch {
    // The name is real, but times can't be resolved without its rules: say so, rather than fail later.
    reject('timezone-known', '/masjid/timezone',
      `${feed.masjid.timezone} is in the IANA time zone database, but not in this platform's copy: update Node.js or the browser.`);
  }
  const dated: [string, string][] = [
    ...feed.days.map((d, i): [string, string] => [`/days/${i}/date`, d.date]),
    ...(feed.jumuah ?? []).flatMap((j, i): [string, string][] => (j.date ? [[`/jumuah/${i}/date`, j.date]] : [])),
    ...(feed.special ?? []).map((s, i): [string, string] => [`/special/${i}/date`, s.date]),
  ];
  for (const [path, date] of dated) if (!isRealDate(date)) reject('date-exists', path, `${date} does not exist.`);
  feed.days.forEach((d, i) => {
    const previous = feed.days[i - 1];
    if (previous && previous.date >= d.date) {
      reject('days-order', `/days/${i}/date`, `${d.date} comes after ${previous.date}: dates must ascend, each once.`);
    }
  });
}

// Drops items (iqamah-after-adhan, jumuah-friday, jumuah-cancel-alone) from the copy, and warns about evening
// times written before noon (late-times-written). A dropped item is not checked further.
function checkItems(feed: Feed, result: CheckResult): void {
  const drop = (rule: string, path: string, message: string) => result.dropped.push({ rule, path, message });
  feed.days.forEach((day, i) => {
    for (const name of PRAYERS) {
      const prayer: Prayer | undefined = day[name];
      if (!prayer) continue;
      const path = `/days/${i}/${name}`;
      const adhan = prayer.adhan === undefined ? undefined : minutes(prayer.adhan);
      if (adhan !== undefined && prayer.iqamah !== null && minutes(prayer.iqamah) < adhan) {
        drop('iqamah-after-adhan', path, `${day.date} ${name}: iqamah ${prayer.iqamah} is before adhan ${prayer.adhan}.`);
        delete day[name];
        continue;
      }
      if (prayer.additional) {
        const kept = prayer.additional.filter((c, k) => {
          if (adhan === undefined || minutes(c.iqamah) >= adhan) return true;
          drop('iqamah-after-adhan', `${path}/additional/${k}`,
            `${day.date} ${name}: additional iqamah ${c.iqamah} is before adhan ${prayer.adhan}.`);
          return false;
        });
        if (kept.length) prayer.additional = kept;
        else delete prayer.additional;
      }
      if (name === 'maghrib' || name === 'isha') {
        const times = [prayer.adhan, prayer.iqamah, ...(prayer.additional ?? []).map((c) => c.iqamah)];
        const early = times.find((t): t is string => typeof t === 'string' && minutes(t) < NOON);
        if (early) {
          result.warnings.push({
            rule: 'late-times-written',
            path,
            message: `${day.date} ${name} at ${early} is before noon: a time after midnight is written 24:00 to 29:59.`,
          });
        }
      }
    }
  });

  if (!feed.jumuah) return;
  const gone = new Set<number>();
  const byDate = new Map<string, number[]>();
  feed.jumuah.forEach((j, k) => {
    if (j.date === undefined) return;
    if (weekday(j.date) !== FRIDAY) {
      drop('jumuah-friday', `/jumuah/${k}`, `Jumu'ah on ${j.date}, which is not a Friday.`);
      gone.add(k);
      return;
    }
    byDate.set(j.date, [...(byDate.get(j.date) ?? []), k]);
  });
  for (const [date, entries] of byDate) {
    if (entries.length > 1 && entries.some((k) => feed.jumuah?.[k]?.khutbah === null)) {
      for (const k of entries) {
        drop('jumuah-cancel-alone', `/jumuah/${k}`, `Jumu'ah on ${date} is both cancelled and scheduled.`);
        gone.add(k);
      }
      result.unknownJumuahDates.push(date);
    }
  }
  feed.jumuah = feed.jumuah.filter((_, k) => !gone.has(k));
  if (!feed.jumuah.length) delete feed.jumuah;
}

// A warning for each string with a character SPEC §3.10 forbids (text-chars), at its path in `feed` as it is now, and
// each such string made safe to show (display-controls). The schema of 0.3 and later rejects them; older versions
// allow them. Extensions (x- fields) are left as they are: their consumers decide.
function checkText(feed: Feed): Problem[] {
  const warnings: Problem[] = [];
  const visit = (node: unknown, path: string): unknown => {
    if (typeof node === 'string') {
      if (!UNSAFE_TEXT.test(node)) return node;
      warnings.push({
        rule: 'text-chars',
        path,
        message: 'A control character, line break or bidirectional formatting character: removed before it is shown.',
      });
      return plainText(node);
    }
    if (Array.isArray(node)) node.forEach((item, i) => (node[i] = visit(item, `${path}/${i}`)));
    else if (node !== null && typeof node === 'object') {
      const object = node as Record<string, unknown>;
      for (const name of Object.keys(object)) {
        if (!name.startsWith('x-')) object[name] = visit(object[name], `${path}/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`);
      }
    }
    return node;
  };
  visit(feed, '');
  return warnings;
}

function checkCoverage(feed: Feed, now: Date, result: CheckResult): void {
  if (Number.isNaN(now.getTime())) throw new RangeError('options.now is not a valid time');
  const today = dateIn(feed.masjid.timezone, now);
  const last = feed.days[feed.days.length - 1]?.date ?? '';
  const path = `/days/${feed.days.length - 1}/date`;
  if (last < today) {
    result.warnings.push({ rule: 'feed-ended', path, message: `The last date is ${last}, before today (${today}).` });
  } else if (last < addDays(today, 13)) {
    result.warnings.push({
      rule: 'days-coverage',
      path,
      message: `The feed ends on ${last}: it should cover at least the next 14 days from today (${today}).`,
    });
  }
}
