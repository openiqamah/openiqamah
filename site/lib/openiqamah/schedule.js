// What a checked feed says about a given date: congregations with their instants, and Jumu'ah.
import { SCHEMAS, asInput } from './check.js';
import { JsonError, decodeUtf8, parseIJson } from './json.js';
import { addDays, dateIn, dayNumber, resolveTime, weekday } from './time.js';
import { PRAYERS } from './types.js';
const FRIDAY = 5;
/**
 * Jumu'ah on a date (SPEC §3.6). Entries with that date replace the regular weekly schedule. The regular schedule
 * applies only from the first date in `days` to the last: outside them the feed doesn't say.
 */
export function jumuahOn(result, date) {
    const feed = result.feed;
    if (weekday(date) !== FRIDAY)
        return { status: 'not-friday' };
    if (!feed || result.unknownJumuahDates.includes(date))
        return { status: 'unknown' };
    const all = feed.jumuah ?? [];
    const dated = all.filter((j) => j.date === date);
    const first = dated[0];
    if (first?.khutbah === null)
        return first.note === undefined ? { status: 'cancelled' } : { status: 'cancelled', note: first.note };
    if (dated.length)
        return { status: 'held', entries: dated };
    const covered = date >= (feed.days[0]?.date ?? '') && date <= (feed.days[feed.days.length - 1]?.date ?? '');
    const regular = covered ? all.filter((j) => j.date === undefined) : [];
    return regular.length ? { status: 'held', entries: regular } : { status: 'unknown' };
}
const optional = (key, value) => (value === undefined ? {} : { [key]: value });
/**
 * Every congregation on a date, in order. Daily prayers come only from `days`: a date the feed doesn't have has none
 * (rule no-extrapolation). Jumu'ah follows `jumuahOn`.
 */
export function congregationsOn(result, date) {
    const feed = result.feed;
    if (!feed)
        return [];
    const zone = feed.masjid.timezone;
    const found = [];
    const day = feed.days.find((d) => d.date === date);
    for (const name of PRAYERS) {
        const prayer = day?.[name];
        if (!prayer || prayer.iqamah === null)
            continue;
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
            if (j.khutbah === null)
                continue;
            found.push({
                kind: 'jumuah', name: 'jumuah', date, time: j.khutbah, at: resolveTime(date, j.khutbah, zone),
                ...optional('iqamah', j.iqamah), ...optional('location', j.location), ...optional('note', j.note),
            });
        }
    }
    for (const s of feed.special ?? []) {
        if (s.date !== date)
            continue;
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
export function nextCongregation(result, now) {
    const feed = result.feed;
    if (!feed)
        return undefined;
    // Only the feed's own dates, and Fridays for the regular Jumu'ah, can have a congregation: looking at every date in
    // between would take millions of steps for a feed with a date far in the future.
    const dated = new Set([
        ...feed.days.map((d) => d.date),
        ...(feed.special ?? []).map((s) => s.date),
        ...(feed.jumuah ?? []).flatMap((j) => (j.date ? [j.date] : [])),
    ]);
    // From yesterday: an entry for yesterday at 24:30 is tonight.
    const today = dayNumber(dateIn(feed.masjid.timezone, now));
    const from = today > dayNumber('0000-01-01') ? addDays('1970-01-01', today - 1) : '0000-01-01';
    const dates = [...dated].filter((d) => d >= from).sort();
    // The Fridays from `from` to the last date in `days` that have no entry of their own: each has the regular Jumu'ah.
    const lastDay = feed.days[feed.days.length - 1]?.date ?? '';
    const regular = (feed.jumuah ?? []).some((j) => j.date === undefined);
    const start = from > (feed.days[0]?.date ?? '') ? from : feed.days[0]?.date ?? '';
    let friday = regular && start <= lastDay ? dayNumber(start) + ((FRIDAY - weekday(start) + 7) % 7) : Infinity;
    const end = dayNumber(lastDay);
    let k = 0;
    // The next date to look at: the earlier of the next date with an entry, and the next Friday without one.
    const nextDate = () => {
        let regularFriday;
        for (; friday <= end && regularFriday === undefined; friday += 7) {
            const date = addDays('1970-01-01', friday);
            if (!dated.has(date))
                regularFriday = date;
        }
        const d = dates[k];
        if (regularFriday !== undefined && (d === undefined || regularFriday < d))
            return regularFriday;
        if (regularFriday !== undefined)
            friday -= 7; // not used yet: look at it again next time
        if (d !== undefined)
            k++;
        return d;
    };
    for (let date = nextDate(); date !== undefined;) {
        const following = nextDate();
        const next = congregationsOn(result, date).find((o) => o.at > now);
        if (next) {
            // A time from 24:00 is on the next date, where an earlier congregation of that date may come before it.
            const tomorrow = following !== undefined && dayNumber(following) === dayNumber(date) + 1
                ? congregationsOn(result, following).find((o) => o.at > now)
                : undefined;
            return tomorrow && tomorrow.at < next.at ? tomorrow : next;
        }
        date = following;
    }
    return undefined;
}
/**
 * The oldest version whose schema the document is valid in, read as that version (rule oldest-version): what a
 * producer should declare. Undefined when it is valid in none.
 */
export function oldestVersion(given) {
    const input = asInput(given);
    let document;
    try {
        document = parseIJson(typeof input === 'string' ? input : decodeUtf8(input));
    }
    catch (e) {
        if (e instanceof JsonError)
            return undefined;
        throw e;
    }
    if (typeof document !== 'object' || document === null || Array.isArray(document))
        return undefined;
    const versions = Object.keys(SCHEMAS).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    return versions.find((v) => SCHEMAS[v]?.({ ...document, openiqamah: v }));
}
