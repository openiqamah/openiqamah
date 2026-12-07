// What a checked feed says about a given date: congregations with their instants, and Jumu'ah.

import { SCHEMAS } from './check.js';
import { JsonError, decodeUtf8, parseIJson } from './json.js';
import { addDays, dateIn, resolveTime, weekday } from './time.js';
import { PRAYERS } from './types.js';
import type { CheckResult, DateString, Feed, Jumuah, PrayerName, Time } from './types.js';

const FRIDAY = 5;

export interface Occurrence {
  kind: 'prayer' | 'jumuah' | 'special';
  /** The prayer (`fajr` to `isha`), `jumuah`, or the special prayer's name. */
  name: PrayerName | 'jumuah' | string;
  /** The date of the entry, which for a time from 24:00 is the day before the instant's own date. */
  date: DateString;
  /** When the congregation starts: the iqamah, or for Jumu'ah the khutbah. */
  time: Time;
  at: Date;
  /** For a daily prayer: false for an `additional` congregation. */
  main?: boolean;
  location?: string;
  note?: string;
  /** Jumu'ah only: when the prayer itself starts. */
  iqamah?: Time;
}

export type JumuahStatus =
  | { status: 'held'; entries: Jumuah[] }
  | { status: 'cancelled'; note?: string }
  /** The feed doesn't say, or contradicts itself (rule jumuah-cancel-alone). */
  | { status: 'unknown' }
  | { status: 'not-friday' };

/** Jumu'ah on a date: dated entries for it replace the regular weekly schedule (SPEC §3.6). */
export function jumuahOn(result: CheckResult, date: DateString): JumuahStatus {
  const feed = result.feed;
  if (weekday(date) !== FRIDAY) return { status: 'not-friday' };
  if (!feed || result.unknownJumuahDates.includes(date)) return { status: 'unknown' };
  const all = feed.jumuah ?? [];
  const dated = all.filter((j) => j.date === date);
  const first = dated[0];
  if (first?.khutbah === null) return first.note === undefined ? { status: 'cancelled' } : { status: 'cancelled', note: first.note };
  const entries = dated.length ? dated : all.filter((j) => j.date === undefined);
  return entries.length ? { status: 'held', entries } : { status: 'unknown' };
}

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as Partial<Record<K, V>>;

/**
 * Every congregation on a date, in order. Daily prayers come only from `days`: a date the feed doesn't have has none
 * (rule no-extrapolation). Jumu'ah follows `jumuahOn`.
 */
export function congregationsOn(result: CheckResult, date: DateString): Occurrence[] {
  const feed = result.feed;
  if (!feed) return [];
  const zone = feed.masjid.timezone;
  const found: Occurrence[] = [];
  const day = feed.days.find((d) => d.date === date);
  for (const name of PRAYERS) {
    const prayer = day?.[name];
    if (!prayer || prayer.iqamah === null) continue;
    found.push({ kind: 'prayer', name, date, time: prayer.iqamah, at: resolveTime(date, prayer.iqamah, zone), main: true });
    for (const c of prayer.additional ?? []) {
      found.push({
        kind: 'prayer', name, date, time: c.iqamah, at: resolveTime(date, c.iqamah, zone), main: false,
        ...optional('location', c.location), ...optional('note', c.note),
      });
    }
  }
  const jumuah = jumuahOn(result, date);
  if (jumuah.status === 'held') {
    for (const j of jumuah.entries) {
      if (j.khutbah === null) continue;
      found.push({
        kind: 'jumuah', name: 'jumuah', date, time: j.khutbah, at: resolveTime(date, j.khutbah, zone),
        ...optional('iqamah', j.iqamah), ...optional('location', j.location), ...optional('note', j.note),
      });
    }
  }
  for (const s of feed.special ?? []) {
    if (s.date !== date) continue;
    for (const time of s.times) {
      found.push({
        kind: 'special', name: s.name, date, time, at: resolveTime(date, time, zone),
        ...optional('location', s.location), ...optional('note', s.note),
      });
    }
  }
  return found.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** The next congregation that starts after `now`, within the dates the feed covers. */
export function nextCongregation(result: CheckResult, now: Date): Occurrence | undefined {
  const feed = result.feed;
  if (!feed) return undefined;
  // Only the feed's own dates, and Fridays for the regular Jumu'ah, can have a congregation: looking at every date in
  // between would take millions of steps for a feed with a date far in the future.
  const dated = new Set([
    ...feed.days.map((d) => d.date),
    ...(feed.special ?? []).map((s) => s.date),
    ...(feed.jumuah ?? []).flatMap((j) => (j.date ? [j.date] : [])),
  ]);
  const sorted = [...dated].sort();
  const last = sorted[sorted.length - 1];
  if (last === undefined) return undefined;
  // From yesterday: an entry for yesterday at 24:30 is tonight.
  const from = addDays(dateIn(feed.masjid.timezone, now), -1);
  const dates = sorted.filter((d) => d >= from);
  const regular = (feed.jumuah ?? []).some((j) => j.date === undefined);
  // The Fridays from `from` up to `last` that have no date of their own: each has the regular Jumu'ah. Dates are compared
  // as text, so a year past 9999 ends the walk too.
  let friday: DateString | undefined = regular ? addDays(from, (FRIDAY - weekday(from) + 7) % 7) : undefined;
  const nextFriday = (): DateString | undefined => {
    while (friday !== undefined && friday.length === 10 && friday <= last && dated.has(friday)) friday = addDays(friday, 7);
    return friday !== undefined && friday.length === 10 && friday <= last ? friday : undefined;
  };
  for (let k = 0; ;) {
    const f = nextFriday();
    const d = dates[k];
    let date: DateString;
    if (f !== undefined && (d === undefined || f < d)) {
      date = f;
      friday = addDays(f, 7);
    } else if (d !== undefined) {
      date = d;
      k++;
    } else {
      return undefined;
    }
    const next = congregationsOn(result, date).find((o) => o.at > now);
    if (next) return next;
  }
}

/**
 * The oldest version whose schema the document is valid in, read as that version (rule oldest-version): what a
 * producer should declare. Undefined when it is valid in none.
 */
export function oldestVersion(input: Uint8Array | string): string | undefined {
  let document: unknown;
  try {
    document = parseIJson(typeof input === 'string' ? input : decodeUtf8(input));
  } catch (e) {
    if (e instanceof JsonError) return undefined;
    throw e;
  }
  if (typeof document !== 'object' || document === null || Array.isArray(document)) return undefined;
  const versions = Object.keys(SCHEMAS).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return versions.find((v) => SCHEMAS[v]?.({ ...(document as Feed), openiqamah: v }));
}
