// Shows what checkFeed found: problems by rule ID, then the times the feed resolves to.
// Feed content is untrusted (SPEC rule display-text): it only ever becomes text nodes, never HTML or a URL. The page's
// Content Security Policy enforces Trusted Types, so an HTML sink would throw rather than run.

import { addDays, congregationsOn, dateIn, jumuahOn, oldestVersion, plainText } from '/lib/openiqamah/index.js';

const RULES = 'https://github.com/openiqamah/openiqamah/blob/main/SPEC.md#appendix-a-rules';

/** Creates an element. Attribute values and children are set as text; children may be nodes, strings or arrays. */
export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null && value !== false) node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
  return node;
}

const HEADLINES = {
  reject: 'Rejected: apps will not use this feed.',
  drop: 'Usable, but apps will leave out some items.',
  warn: 'Usable, with warnings.',
  accept: 'Valid: no problems found.',
};

/** The outcome as the conformance suite names it. */
export function outcome(result) {
  if (!result.accepted) return 'reject';
  return result.dropped.length ? 'drop' : result.warnings.length ? 'warn' : 'accept';
}

function problemList(kind, problems) {
  return el('ul', { class: 'problems' }, problems.map((p) =>
    el('li', { 'data-kind': kind, 'data-rule': p.rule, 'data-path': p.path },
      el('a', { class: 'rule', href: RULES }, el('code', {}, p.rule)),
      p.path ? el('code', { class: 'path' }, p.path) : null,
      el('span', {}, p.message))));
}

/**
 * Replaces `target`'s content with a report, and returns its headline.
 * `http` is a list of problems with how the feed was served, when it was fetched.
 */
export function renderReport(target, result, input, now, http = [], drafts = []) {
  const kind = outcome(result);
  const section = el('section', { class: `report ${kind}`, 'data-outcome': kind, 'data-version': result.version },
    el('h2', {}, HEADLINES[kind]));
  if (result.version) {
    const oldest = result.accepted ? oldestVersion(input) : undefined;
    // A rejected feed's version is whatever the document says: shown as text that can't reorder the rest
    // (display-controls, display-isolate).
    section.append(el('p', {}, 'It declares version ', el('bdi', {}, plainText(result.version)), '.',
      drafts.includes(result.version)
        ? ` That is a draft, which may still change: apps don't read it yet, so don't publish a feed that declares it.`
        : null,
      oldest && oldest !== result.version
        ? ` It is also valid as ${oldest}: declare ${oldest}, so that more apps can read it (rule oldest-version).`
        : null));
  }
  if (result.rejected) {
    const schema = result.rejected.rule === 'schema-valid' && result.schemaErrors.length;
    section.append(el('h3', {}, 'Why it is rejected'),
      problemList('rejected', [result.rejected]),
      schema && result.schemaErrors.length > 1 ? [el('h3', {}, 'All schema errors'), problemList('schema', result.schemaErrors)] : null);
  }
  if (result.dropped.length) {
    section.append(el('h3', {}, 'Items apps will leave out'), problemList('dropped', result.dropped));
  }
  if (result.warnings.length) section.append(el('h3', {}, 'Warnings'), problemList('warning', result.warnings));
  if (http.length) section.append(el('h3', {}, 'How it is served'), problemList('http', http));
  if (result.feed) section.append(timesTable(result, now));
  target.replaceChildren(section);
  return HEADLINES[kind];
}

const LABELS = { fajr: 'Fajr', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha', jumuah: "Jumu'ah khutbah" };

function localParts(zone, at) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(at);
  const part = (type) => parts.find((p) => p.type === type)?.value;
  return `${part('hour')}:${part('minute')}`;
}

/** Up to 7 dates of congregations, from today in the masjid's time zone, or from the feed's first date. */
function timesTable(result, now) {
  const feed = result.feed;
  const zone = feed.masjid.timezone;
  const dates = [
    ...feed.days.map((d) => d.date),
    ...(feed.jumuah ?? []).flatMap((j) => (j.date ? [j.date] : [])),
    ...(feed.special ?? []).map((s) => s.date),
  ].sort();
  const first = dates[0];
  const last = dates[dates.length - 1];
  const today = dateIn(zone, now);
  const start = today >= first && today <= last ? today : first;
  const starts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    timeZoneName: 'short',
  });
  const rows = [];
  // The loop ends at the last date without asking for the date after it: after 9999-12-31 there is none.
  for (let date = start, n = 0; n < 7; date = addDays(date, 1), n++) {
    const found = congregationsOn(result, date);
    for (const o of found) {
      // Text from the feed is isolated, so that right-to-left text can't reorder what is next to it (display-isolate).
      const label = o.kind === 'special' ? el('bdi', {}, o.name) : `${LABELS[o.name]}${o.main === false ? ' (additional)' : ''}`;
      const [hh, mm] = o.time.split(':');
      const late = Number(hh) >= 24;
      const moved = localParts(zone, o.at) !== `${String(Number(hh) % 24).padStart(2, '0')}:${mm}`;
      rows.push(el('tr', { 'data-date': date, 'data-utc': o.at.toISOString().replace('.000Z', 'Z') },
        el('td', {}, date),
        el('td', {}, label, o.location ? el('small', { dir: 'auto' }, o.location) : null, o.note ? el('small', { dir: 'auto' }, o.note) : null),
        el('td', {}, el('code', {}, o.time), o.iqamah ? el('small', {}, `iqamah ${o.iqamah}`) : null),
        el('td', {}, starts.format(o.at),
          late ? el('small', {}, 'after midnight: the next date') : null,
          moved ? el('small', {}, 'moved later: the clocks change at this time') : null),
        el('td', {}, el('code', {}, o.at.toISOString().slice(0, 16).replace('T', ' ')))));
    }
    const jumuah = jumuahOn(result, date);
    const say = (...text) => rows.push(el('tr', { 'data-date': date }, el('td', {}, date), el('td', { colspan: 4 }, ...text)));
    if (jumuah.status === 'cancelled') say("No Jumu'ah this Friday.", jumuah.note ? [' ', el('bdi', {}, jumuah.note)] : null);
    else if (jumuah.status === 'unknown' && result.unknownJumuahDates.includes(date)) {
      say("Jumu'ah unknown: the feed both cancels and schedules it (rule jumuah-cancel-alone).");
    } else if (!found.length) say('No congregations listed.');
    if (date >= last) break;
  }
  return el('div', {},
    el('h3', {}, `Times, in ${zone}`),
    el('p', { class: 'hint' }, 'How an app reads each time (SPEC §3.4). Times from 24:00 are on the next date; a time the clocks skip moves later.'),
    el('div', { class: 'table' }, el('table', {},
      el('thead', {}, el('tr', {}, ['Date', 'Congregation', 'Written', 'Starts', 'UTC'].map((h) => el('th', {}, h)))),
      el('tbody', {}, rows))));
}
