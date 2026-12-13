// Converting SalahAPI 1.0 CSV to an Open Iqamah feed (SPEC §8).
// SalahAPI columns: day, sunrise, and <prayer>_athan and <prayer>_iqama for fajr, dhuhr, asr, maghrib and isha.
// Its times follow the publisher's timeFormat, such as HH:mm, HH:mm:ss or hh:mm A; all of them are read here.
import { oldestVersion } from './schedule.js';
import { isRealDate } from './time.js';
import { PRAYERS } from './types.js';
/** Reads CSV (RFC 4180): quoted fields with doubled quotes, CRLF or LF line ends, a byte order mark ignored. */
export function parseCsv(text) {
    return parseCsvLines(text).map((row) => row.cells);
}
/** As parseCsv, with the line of the file each row starts on: blank lines, and line breaks inside quotes, count. */
function parseCsvLines(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let fieldStart = true;
    let line = 1;
    let rowLine = 1;
    const endField = () => {
        row.push(field);
        field = '';
        fieldStart = true;
    };
    const endRow = () => {
        endField();
        rows.push({ cells: row, line: rowLine });
        row = [];
    };
    for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
        const c = text[i];
        const lineEnd = c === '\n' || c === '\r';
        if (lineEnd && c === '\r' && text[i + 1] === '\n')
            i++;
        if (lineEnd)
            line++;
        if (quoted) {
            if (lineEnd)
                field += text[i] === '\n' && c === '\r' ? '\r\n' : c;
            else if (c !== '"')
                field += c;
            else if (text[i + 1] === '"') {
                field += '"';
                i++;
            }
            else
                quoted = false;
        }
        else if (c === '"' && fieldStart) {
            quoted = true;
            fieldStart = false;
        }
        else if (c === ',')
            endField();
        else if (lineEnd) {
            endRow();
            rowLine = line;
        }
        else {
            field += c;
            fieldStart = false;
        }
    }
    if (quoted)
        throw new SyntaxError('A quoted field is not closed.');
    if (!fieldStart || row.length)
        endRow();
    return rows.filter((r) => r.cells.some((f) => f.trim() !== ''));
}
const MAX_DAYS = 400;
const TIME = /^([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?\s*([AaPp][Mm])?$/;
/** Minutes from midnight, seconds dropped; undefined when the text isn't a time. */
function readTime(text) {
    const m = TIME.exec(text.trim());
    if (!m)
        return undefined;
    let hour = Number(m[1]);
    const minute = Number(m[2]);
    if (minute > 59 || Number(m[3] ?? 0) > 59)
        return undefined;
    if (m[4]) {
        if (hour < 1 || hour > 12)
            return undefined;
        hour = (hour % 12) + (m[4].toLowerCase() === 'pm' ? 12 : 0);
    }
    else if (hour > 29)
        return undefined;
    return hour * 60 + minute;
}
const two = (n) => String(n).padStart(2, '0');
const writeTime = (minutes) => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
function readDate(text, format) {
    const t = text.trim();
    let date;
    if (format === 'YYYY-MM-DD')
        date = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(t) ? t : undefined;
    else {
        const m = /^([0-9]{1,2})\/([0-9]{1,2})\/([0-9]{4})$/.exec(t);
        if (m) {
            const [month, day] = format === 'MM/DD/YYYY' ? [m[1], m[2]] : [m[2], m[1]];
            date = `${m[3]}-${two(Number(month))}-${two(Number(day))}`;
        }
    }
    return date && isRealDate(date) ? date : undefined;
}
const EVENING = ['maghrib', 'isha'];
const DAY = 24 * 60;
/** Converts SalahAPI 1.0 CSV to a feed. Never throws for bad input: see `problems`. */
export function fromSalahApi(csv, options) {
    const problems = [];
    const format = options.dateFormat ?? 'YYYY-MM-DD';
    let rows;
    try {
        rows = parseCsvLines(csv);
    }
    catch (e) {
        rows = [];
        problems.push(e.message);
    }
    const header = (rows[0]?.cells ?? []).map((h) => h.trim().toLowerCase());
    const column = (name) => header.indexOf(name);
    if (rows[0] && column('day') < 0)
        problems.push(`Line ${rows[0].line}: there is no "day" column. Is the first line the column names?`);
    const byDate = new Map();
    if (column('day') >= 0) {
        rows.slice(1).forEach(({ cells, line }) => {
            const cell = (name) => cells[column(name)]?.trim() ?? '';
            const date = readDate(cell('day'), format);
            if (!date)
                return problems.push(`Line ${line}: "${cell('day')}" is not a date written ${format}.`);
            if (byDate.has(date))
                return problems.push(`Line ${line}: ${date} is already on an earlier line.`);
            if (options.from && date < options.from)
                return;
            const time = (name, prayer) => {
                const text = cell(name);
                if (!text)
                    return undefined;
                let minutes = readTime(text);
                if (minutes === undefined) {
                    problems.push(`Line ${line}: ${name} "${text}" is not a time.`);
                    return undefined;
                }
                // An evening time after midnight is written from 24:00 (SPEC §3.4, §8).
                if (prayer && EVENING.includes(prayer) && minutes < 6 * 60)
                    minutes += DAY;
                if (minutes >= DAY && !(prayer && EVENING.includes(prayer))) {
                    problems.push(`Line ${line}: ${name} "${text}" is after midnight, which only Maghrib and Isha can be.`);
                    return undefined;
                }
                return writeTime(minutes);
            };
            const day = { date };
            const sunrise = time('sunrise');
            if (sunrise)
                day.sunrise = sunrise;
            for (const prayer of PRAYERS) {
                const iqamah = time(`${prayer}_iqama`, prayer);
                const adhan = time(`${prayer}_athan`, prayer);
                if (!iqamah)
                    continue;
                const entry = adhan ? { adhan, iqamah } : { iqamah };
                day[prayer] = entry;
            }
            byDate.set(date, day);
        });
    }
    let days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (!days.length)
        problems.push('No dates to publish.');
    if (days.length > MAX_DAYS) {
        problems.push(`A feed holds at most ${MAX_DAYS} dates; only the first ${MAX_DAYS} are kept.`);
        days = days.slice(0, MAX_DAYS);
    }
    const feed = {
        openiqamah: '0.2',
        masjid: options.masjid,
        updatedAt: options.updatedAt ?? new Date().toISOString().replace(/\.[0-9]{3}Z$/, 'Z'),
        days,
    };
    if (options.jumuah?.length)
        feed.jumuah = options.jumuah;
    if (options.calculation && Object.keys(options.calculation).length)
        feed.calculation = options.calculation;
    const oldest = oldestVersion(JSON.stringify(feed));
    if (oldest)
        feed.openiqamah = oldest;
    return { feed, problems };
}
