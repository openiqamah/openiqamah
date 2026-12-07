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
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

/** Whether a `YYYY-MM-DD` date exists in the Gregorian calendar (rule date-exists). */
export function isRealDate(date: string): boolean {
  const m = DATE.exec(date);
  if (!m) return false;
  return format(utcMidnight(Number(m[1]), Number(m[2]), Number(m[3]))) === date;
}

export function addDays(date: DateString, days: number): DateString {
  const [y, m, d] = parts(date);
  return format(utcMidnight(y, m, d + days));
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
  for (const { type, value } of f.formatToParts(new Date(epochMs))) p[type] = Number(value);
  const wall = utcMidnight(p.year ?? NaN, p.month ?? NaN, p.day ?? NaN).getTime();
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

/** The date in a time zone at an instant: "today" for a feed is the date in `masjid.timezone`. */
export function dateIn(timeZone: string, at: Date): DateString {
  return format(new Date(wallClock(timeZone, at.getTime())));
}
