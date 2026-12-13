// Dates, times and time zones (SPEC §3.4). Uses the platform's time zone data through Intl.

import type { DateString, Time } from './types.js';

const DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const TIME = /^([0-9]{2}):([0-5][0-9])$/;
const DAY_MS = 86_400_000;

function utcMidnight(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day); // unlike Date.UTC, keeps years 0 to 99 as they are
  return date;
}

function parts(date: DateString): [number, number, number] {
  const m = DATE.exec(date);
  if (!m) throw new RangeError(`Not a date: ${date}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function format(date: Date): DateString {
  const year = date.getUTCFullYear();
  // A date is four digits of year: one outside them could not be compared or read back.
  if (!(year >= 0 && year <= 9999)) throw new RangeError('A date outside the years 0000 to 9999.');
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  return `${pad(year, 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

/** Whether a `YYYY-MM-DD` date exists in the Gregorian calendar (rule date-exists). */
export function isRealDate(date: string): boolean {
  const m = DATE.exec(date);
  if (!m) return false;
  return format(utcMidnight(Number(m[1]), Number(m[2]), Number(m[3]))) === date;
}

/** The date `days` after `date`. Throws RangeError when that is outside the years 0000 to 9999. */
export function addDays(date: DateString, days: number): DateString {
  const [y, m, d] = parts(date);
  return format(utcMidnight(y, m, d + days));
}

/** Days since 1970-01-01, to compare dates and count the days between them. */
export function dayNumber(date: DateString): number {
  const [y, m, d] = parts(date);
  return utcMidnight(y, m, d).getTime() / DAY_MS;
}

/** 0 is Sunday, 5 is Friday. A date's weekday does not depend on a time zone. */
export function weekday(date: DateString): number {
  const [y, m, d] = parts(date);
  return utcMidnight(y, m, d).getUTCDay();
}

/** Minutes from the start of the entry's date: `24:15` is 1455. This is how SPEC §3.4 compares times. */
export function minutes(time: Time): number {
  const m = TIME.exec(time);
  if (!m) throw new RangeError(`Not a time: ${JSON.stringify(time)}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function wallClock(timeZone: string, epochMs: number): number {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      era: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  const p: Record<string, number> = {};
  let beforeChrist = false;
  for (const { type, value } of f.formatToParts(new Date(epochMs))) {
    if (type === 'era') beforeChrist = value.startsWith('B');
    else p[type] = Number(value);
  }
  // The year before 1 AD is written 1 BC: it is year 0000 here, as in ISO 8601.
  const year = beforeChrist ? 1 - (p.year ?? NaN) : p.year ?? NaN;
  const wall = utcMidnight(year, p.month ?? NaN, p.day ?? NaN).getTime();
  return wall + ((p.hour ?? NaN) * 3600 + (p.minute ?? NaN) * 60 + (p.second ?? NaN)) * 1000;
}

/** The time zone's offset from UTC at an instant, in milliseconds. */
function offsetAt(timeZone: string, epochMs: number): number {
  const whole = Math.floor(epochMs / 1000) * 1000;
  return wallClock(timeZone, whole) - whole;
}

/**
 * The instant of a time on an entry's date in the masjid's time zone (rule local-time). A time from 24:00 is on the
 * next date. A time that does not exist, because clocks went forward, moves later by the length of the gap; a time
 * that happens twice, because clocks went back, is the first. Throws RangeError for a time zone the platform lacks.
 */
export function resolveTime(date: DateString, time: Time, timeZone: string): Date {
  const [y, m, d] = parts(date);
  const total = minutes(time);
  // The wall-clock time, written as if it were UTC.
  const local = utcMidnight(y, m, d + Math.floor(total / 1440)).getTime() + (total % 1440) * 60_000;
  // Offsets a day either side: real time zones change at most once in that span.
  const before = offsetAt(timeZone, local - DAY_MS);
  const after = offsetAt(timeZone, local + DAY_MS);
  const fits = [local - before, local - after].filter((t) => offsetAt(timeZone, t) === local - t).sort((a, b) => a - b);
  return new Date(fits[0] ?? local - before);
}

/**
 * The date in a time zone at an instant: "today" for a feed is the date in `masjid.timezone`. Throws RangeError when
 * that date is outside the years 0000 to 9999.
 */
export function dateIn(timeZone: string, at: Date): DateString {
  return format(new Date(wallClock(timeZone, at.getTime())));
}

const INSTANT =
  /^([0-9]{4})-([0-9]{2})-([0-9]{2})[Tt]([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]+)?(?:[Zz]|([+-])([0-9]{2}):([0-9]{2}))$/;

/**
 * Reads an RFC 3339 time, such as `2026-12-07T15:00:00Z` or `2026-12-07T10:00:00-05:00`, to the second. Undefined for
 * anything else: a time without an offset, a date or time that doesn't exist, or an instant outside the years 0001
 * to 9999. `new Date(text)` is looser, and reads some forms in the computer's own time zone.
 */
export function parseInstant(text: string): Date | undefined {
  const m = INSTANT.exec(text);
  if (!m) return undefined;
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  const [offsetHour, offsetMinute] = [Number(m[8] ?? 0), Number(m[9] ?? 0)];
  if (!isRealDate(`${m[1]}-${m[2]}-${m[3]}`) || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) return undefined;
  const offset = (m[7] === '-' ? -1 : 1) * (offsetHour * 60 + offsetMinute) * 60_000;
  const at = new Date(utcMidnight(year, month, day).getTime() + ((hour * 60 + minute) * 60 + second) * 1000 - offset);
  return at.getUTCFullYear() >= 1 && at.getUTCFullYear() <= 9999 ? at : undefined;
}
