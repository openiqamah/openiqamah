// Unit tests for the parser, times and schedule helpers, beyond what the conformance suite covers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays, checkFeed, congregationsOn, dateIn, decodeUtf8, isRealDate, jumuahOn, JsonError, minutes, nextCongregation,
  oldestVersion, parseIJson, plainText, resolveTime,
} from '../dist/index.js';

const iso = (d) => d.toISOString().replace('.000Z', 'Z');

test('parseIJson reads JSON like JSON.parse', () => {
  for (const text of ['{}', '[]', '0', '-1.5e3', '"a\\u00e9\\ud83d\\ude00\\n"', '{"a":[1,{"b":null}],"c":true}', ' \t\n{ "x" : false } ']) {
    assert.deepEqual(parseIJson(text), JSON.parse(text), text);
  }
});

test('parseIJson refuses what I-JSON forbids, and what JSON forbids', () => {
  for (const text of [
    '{"a":1,"a":2}', '{"a":{"b":1,"b":1}}', '"\\ud800"', '"\\udc00"', '"\\ud800\\u0041"', '1e400', '{"a":1,}', '[1,]',
    "{'a':1}", '{"a":1} x', '"\u0001"', '01', 'NaN', '"\\x"', '', '[' .repeat(200) + ']'.repeat(200),
  ]) {
    assert.throws(() => parseIJson(text), (e) => e instanceof JsonError && e.rule === 'json-ijson', text);
  }
});

test('a member named __proto__ is data, not a prototype', () => {
  const value = parseIJson('{"__proto__": {"polluted": true}}');
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
  assert.deepEqual(Object.keys(value), ['__proto__']);
  assert.equal({}.polluted, undefined);
});

test('decodeUtf8 refuses a byte order mark and bad UTF-8', () => {
  assert.equal(decodeUtf8(new Uint8Array([0x7b, 0x7d])), '{}');
  for (const bytes of [[0xef, 0xbb, 0xbf, 0x7b, 0x7d], [0x22, 0xff, 0x22], [0x22, 0xed, 0xa0, 0x80, 0x22], [0xc0, 0xaf]]) {
    assert.throws(() => decodeUtf8(new Uint8Array(bytes)), (e) => e.rule === 'json-utf8');
  }
});

test('dates and minutes', () => {
  assert.ok(isRealDate('2028-02-29'));
  for (const d of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-1-1']) assert.ok(!isRealDate(d), d);
  assert.equal(minutes('24:15'), 1455);
  assert.throws(() => minutes('06:15\n'));
});

test('resolveTime follows the local-time rule in unusual time zones', () => {
  const cases = [
    // Southern hemisphere: Sydney's clocks go forward on 2026-10-04 at 02:00.
    ['2026-10-04', '02:30', 'Australia/Sydney', '2026-10-03T16:30:00Z'],
    // Lord Howe Island moves its clocks by 30 minutes.
    ['2026-10-04', '02:15', 'Australia/Lord_Howe', '2026-10-03T15:45:00Z'],
    // No daylight saving time, and an offset that is not whole hours.
    ['2026-06-21', '24:15', 'Asia/Kolkata', '2026-06-21T18:45:00Z'],
    // Samoa skipped 2011-12-30 altogether: every time that day is 24 hours later.
    ['2011-12-30', '12:00', 'Pacific/Apia', '2011-12-30T22:00:00Z'],
    // Back in New York: the first 01:30 of 2026-11-01.
    ['2026-10-31', '25:30', 'America/New_York', '2026-11-01T05:30:00Z'],
  ];
  for (const [date, time, zone, want] of cases) assert.equal(iso(resolveTime(date, time, zone)), want, `${date} ${time} ${zone}`);
});

const feed = (extra = {}) => JSON.stringify({
  openiqamah: '0.2',
  masjid: { name: 'Example Masjid', timezone: 'America/New_York' },
  updatedAt: '2026-12-07T15:00:00Z',
  days: [
    { date: '2026-12-10', fajr: { iqamah: '06:15' }, dhuhr: { iqamah: '12:30', additional: [{ iqamah: '13:30', location: 'Hall' }] }, isha: { iqamah: '24:10' } },
    { date: '2026-12-11', fajr: { iqamah: '06:15' }, dhuhr: { iqamah: null } },
  ],
  jumuah: [{ khutbah: '12:30', iqamah: '13:00' }, { date: '2026-12-25', khutbah: null, note: 'Convention' }],
  special: [{ date: '2026-12-10', name: 'Qiyam', times: ['26:00'] }],
  ...extra,
});

test('congregationsOn lists every congregation of a date, in order', () => {
  const result = checkFeed(feed());
  const list = congregationsOn(result, '2026-12-10').map((o) => `${o.name}${o.main === false ? '+' : ''} ${o.time} ${iso(o.at)}`);
  assert.deepEqual(list, [
    'fajr 06:15 2026-12-10T11:15:00Z',
    'dhuhr 12:30 2026-12-10T17:30:00Z',
    'dhuhr+ 13:30 2026-12-10T18:30:00Z',
    'isha 24:10 2026-12-11T05:10:00Z',
    'Qiyam 26:00 2026-12-11T07:00:00Z',
  ]);
  assert.deepEqual(congregationsOn(result, '2026-12-12'), [], 'no days entry: no daily prayers (no-extrapolation)');
});

test('jumuahOn: regular, cancelled, contradicted, not a Friday', () => {
  const result = checkFeed(feed());
  assert.equal(jumuahOn(result, '2026-12-11').status, 'held');
  assert.deepEqual(jumuahOn(result, '2026-12-25'), { status: 'cancelled', note: 'Convention' });
  assert.equal(jumuahOn(result, '2026-12-10').status, 'not-friday');
  const days = [{ date: '2026-12-10', fajr: { iqamah: '06:15' } }, { date: '2026-12-31', fajr: { iqamah: '06:15' } }];
  const both = checkFeed(feed({ days, jumuah: [{ khutbah: '12:30' }, { date: '2026-12-25', khutbah: null }, { date: '2026-12-25', khutbah: '13:00' }] }));
  assert.deepEqual(jumuahOn(both, '2026-12-25'), { status: 'unknown' });
  assert.equal(jumuahOn(both, '2026-12-18').status, 'held');
  assert.equal(congregationsOn(both, '2026-12-25').length, 0);
});

test("the regular Jumu'ah applies from the first date in days to the last; a dated entry wherever it falls", () => {
  const result = checkFeed(feed({ jumuah: [{ khutbah: '12:30' }, { date: '2027-06-04', khutbah: '13:00' }] }));
  assert.equal(jumuahOn(result, '2026-12-11').status, 'held');
  // The feed's days end on 2026-12-11: it says nothing about later Fridays (SPEC §3.6), nor about earlier ones.
  assert.deepEqual(jumuahOn(result, '2026-12-18'), { status: 'unknown' });
  assert.deepEqual(jumuahOn(result, '2026-12-04'), { status: 'unknown' });
  assert.deepEqual(congregationsOn(result, '2027-05-28'), []);
  assert.deepEqual(congregationsOn(result, '2027-06-04').map((o) => `${o.name} ${o.time}`), ['jumuah 13:00']);
  // nextCongregation and congregationsOn agree: after the last day, only the dated entry is left.
  const next = nextCongregation(result, new Date('2026-12-12T12:00:00Z'));
  assert.equal(`${next.kind} ${next.date}`, 'jumuah 2027-06-04');
});

test('nextCongregation finds tonight\'s late Isha from yesterday\'s entry', () => {
  const result = checkFeed(feed());
  const next = nextCongregation(result, new Date('2026-12-11T05:00:00Z'));
  assert.equal(`${next.name} ${next.date} ${next.time}`, 'isha 2026-12-10 24:10');
  assert.equal(nextCongregation(result, new Date('2027-01-01T00:00:00Z')), undefined);
});

test("nextCongregation: the regular Jumu'ah, a cancelled Friday, and a date far in the future", () => {
  const days = [{ date: '2026-12-10', fajr: { iqamah: '06:15' } }, { date: '2026-12-31', fajr: { iqamah: '06:15' } }];
  const result = checkFeed(feed({ days }));
  // Between two days of the feed, each Friday has the regular Jumu'ah, except the cancelled one.
  let next = nextCongregation(result, new Date('2026-12-17T00:00:00Z'));
  assert.equal(`${next.kind} ${next.date} ${next.time}`, 'jumuah 2026-12-18 12:30');
  next = nextCongregation(result, new Date('2026-12-19T00:00:00Z'));
  assert.equal(`${next.kind} ${next.date}`, 'prayer 2026-12-31');
  assert.equal(nextCongregation(result, new Date('2027-01-01T00:00:00Z')), undefined);
  // A special prayer thousands of years ahead is found without walking every date to it.
  const far = checkFeed(feed({ jumuah: undefined, days: [{ date: '2026-12-10', fajr: { iqamah: '06:15' } }],
    special: [{ date: '9999-12-31', name: 'Far', times: ['10:00'] }] }));
  let started = performance.now();
  next = nextCongregation(far, new Date('2026-12-19T00:00:00Z'));
  assert.equal(`${next.kind} ${next.date}`, 'special 9999-12-31');
  assert.ok(performance.now() - started < 500);
  // Nor does a regular Jumu'ah make it walk every Friday of eight thousand years.
  const wide = checkFeed(feed({ days: [{ date: '2026-12-10' }, { date: '9999-12-31', fajr: { iqamah: '06:15' } }],
    jumuah: [{ khutbah: '12:30' }], special: undefined }));
  started = performance.now();
  next = nextCongregation(wide, new Date('2026-12-19T00:00:00Z'));
  assert.equal(`${next.kind} ${next.date}`, 'jumuah 2026-12-25');
  assert.ok(performance.now() - started < 500);
});

test('nextCongregation: an early congregation of the next date comes before a time from 24:00', () => {
  // Qiyam at 27:45 on the 20th is 03:45 on the 21st; Fajr on the 21st is at 03:15.
  const result = checkFeed(feed({
    masjid: { name: 'M', timezone: 'Europe/London' },
    days: [{ date: '2026-06-20', isha: { iqamah: '22:45' } }, { date: '2026-06-21', fajr: { iqamah: '03:15' } }],
    jumuah: undefined,
    special: [{ date: '2026-06-20', name: 'Qiyam', times: ['27:45'] }],
  }));
  let next = nextCongregation(result, new Date('2026-06-20T22:00:00Z'));
  assert.equal(`${next.name} ${next.date} ${next.time}`, 'fajr 2026-06-21 03:15');
  next = nextCongregation(result, new Date('2026-06-21T02:20:00Z'));
  assert.equal(`${next.name} ${next.date} ${next.time}`, 'Qiyam 2026-06-20 27:45');
});

test('dates at the ends of the calendar', () => {
  // Year 0000 is 1 BC to Intl: a time in it must not come out a year off.
  assert.equal(iso(resolveTime('0000-03-01', '12:00', 'UTC')), '0000-03-01T12:00:00Z');
  assert.equal(dateIn('UTC', new Date('0000-03-01T12:00:00Z')), '0000-03-01');
  assert.equal(addDays('9999-12-30', 1), '9999-12-31');
  // A date has four digits of year: "10000-01-01" could not be read back, and compares before "9999-12-31".
  assert.throws(() => addDays('9999-12-31', 1), RangeError);
  assert.throws(() => addDays('0000-01-01', -1), RangeError);
  assert.throws(() => dateIn('Pacific/Kiritimati', new Date('9999-12-31T12:00:00Z')), RangeError);
  const last = checkFeed(feed({ days: [{ date: '9999-12-31', isha: { iqamah: '24:10' } }], jumuah: undefined, special: undefined }));
  assert.equal(congregationsOn(last, '9999-12-31').length, 1);
  assert.equal(nextCongregation(last, new Date('9999-12-20T00:00:00Z')).date, '9999-12-31');
  // A check near the end of the calendar counts days, and gives the warning it would give in any other year.
  const ending = checkFeed(feed({ days: [{ date: '9999-12-28' }], jumuah: undefined, special: undefined }), { now: '9999-12-25T12:00:00Z' });
  assert.deepEqual(ending.warnings.map((w) => w.rule), ['days-coverage']);
});

test('options.now is a Date or RFC 3339 text, and nothing looser', () => {
  for (const now of ['2026-12-10T12:00:00Z', '2026-12-10T12:00:00.123+05:30', '2026-12-10t12:00:00z', new Date('2026-12-10T12:00:00Z')]) {
    assert.equal(checkFeed(feed(), { now }).accepted, true, String(now));
  }
  // new Date() would read the first three, the second and third in the computer's own time zone.
  for (const now of ['December 10, 2026', '2026-12-10T12:00:00', '2026-12-10', '2026-02-30T12:00:00Z', '2026-12-10T24:00:00Z',
    '2026-12-10T12:00:00+24:00', '0000-01-01T00:00:00Z', '', new Date(NaN)]) {
    assert.throws(() => checkFeed(feed(), { now }), RangeError, String(now));
  }
});

test('the feed has not ended while a time of its last day is still to come', () => {
  // The last day is the 11th in New York, with Isha at 24:10: at 00:05 on the 12th that is five minutes away.
  const late = feed({ days: [{ date: '2026-12-11', isha: { iqamah: '23:30', additional: [{ iqamah: '24:10' }] } }], jumuah: undefined, special: undefined });
  assert.deepEqual(checkFeed(late, { now: '2026-12-12T05:05:00Z' }).warnings.map((w) => w.rule), ['days-coverage']);
  assert.deepEqual(checkFeed(late, { now: '2026-12-12T05:15:00Z' }).warnings.map((w) => w.rule), ['feed-ended']);
  assert.deepEqual(checkFeed(late, { now: '2026-12-13T05:05:00Z' }).warnings.map((w) => w.rule), ['feed-ended']);
});

test('the document is bytes or a string: nothing else skips the size limit', () => {
  const big = new TextEncoder().encode(`{"x-pad":"${'a'.repeat(1_048_576)}"}`);
  for (const input of [big, big.buffer, new DataView(big.buffer), Buffer.from(big)]) {
    assert.equal(checkFeed(input).rejected?.rule, 'size-limit', input.constructor.name);
  }
  const small = new TextEncoder().encode(feed());
  assert.equal(checkFeed(small.buffer).accepted, true);
  assert.equal(oldestVersion(small.buffer), '0.2');
  for (const input of [undefined, null, 7, {}, [1]]) assert.throws(() => checkFeed(input), TypeError);
});

test('a message quotes the document in ASCII, and only a little of it', () => {
  const name = `${'\u202e'.repeat(3)}${'n'.repeat(500_000)}`;
  const twice = checkFeed(`{"${name}":1,"${name}":2}`);
  assert.equal(twice.rejected?.rule, 'json-ijson');
  assert.ok(twice.rejected.message.length < 200, String(twice.rejected.message.length));
  assert.match(twice.rejected.message, /^[\x20-\x7e]+$/);
  const version = checkFeed(feed({ openiqamah: 'v'.repeat(500_000) }));
  assert.ok(version.rejected.message.length < 200);
});

test('a field the schema does not have is named by its path', () => {
  const day = { date: '2026-12-10', fajr: { iqama: '06:15', iqamah: '06:15' }, 'a/b': 1 };
  const result = checkFeed(feed({ days: [day] }));
  assert.deepEqual(result.schemaErrors.map((e) => e.path).sort(), ['/days/0/a~1b', '/days/0/fajr/iqama']);
});

test('a document with very many problems is checked in linear time', () => {
  // Schema errors: one for each of 60,000 items.
  const invalid = feed({ special: Array.from({ length: 60_000 }, () => ({ d: 1 })) });
  let started = performance.now();
  assert.ok(checkFeed(invalid).schemaErrors.length > 60_000);
  assert.ok(performance.now() - started < 2000, 'schema errors');
  // Dropped items with text warnings inside them: 2000 of one, 10,000 of the other.
  const prayer = { adhan: '10:00', iqamah: '09:00', additional: Array.from({ length: 5 }, () => ({ iqamah: '09:30', note: 'a\u202eb' })) };
  const days = Array.from({ length: 400 }, (_, i) => ({ date: addDays('2026-01-01', i), fajr: prayer, dhuhr: prayer, asr: prayer, maghrib: prayer, isha: prayer }));
  started = performance.now();
  const result = checkFeed(feed({ days, jumuah: undefined, special: undefined }));
  assert.equal(result.dropped.length, 2000);
  assert.deepEqual(result.warnings, []);
  assert.ok(performance.now() - started < 1000, 'dropped items');
});

test('a time zone the platform lacks is rejected, not thrown', () => {
  const real = Intl.DateTimeFormat;
  Intl.DateTimeFormat = function (locale, options) {
    if (options?.timeZone === 'America/Ciudad_Juarez') throw new RangeError('Invalid time zone specified');
    return new real(locale, options);
  };
  try {
    const result = checkFeed(feed({ masjid: { name: 'M', timezone: 'America/Ciudad_Juarez' } }), { now: '2026-12-10T12:00:00Z' });
    assert.equal(result.rejected?.rule, 'timezone-known');
  } finally {
    Intl.DateTimeFormat = real;
  }
});

test('oldestVersion is the oldest schema a feed is valid in', () => {
  const plain = feed({ jumuah: undefined, special: undefined, days: [{ date: '2026-12-10', fajr: { iqamah: '06:15' } }] });
  assert.equal(oldestVersion(plain), '0.1');
  assert.equal(oldestVersion(feed()), '0.2');
  assert.equal(oldestVersion('{"a":1,"a":2}'), undefined);
});

test('the cleaned feed leaves out dropped items, and the input is not changed', () => {
  const text = feed({ days: [{ date: '2026-12-10', fajr: { adhan: '05:50', iqamah: '05:30' }, dhuhr: { adhan: '11:51', iqamah: '12:30', additional: [{ iqamah: '11:00' }] } }] });
  const result = checkFeed(text);
  assert.equal(result.feed.days[0].fajr, undefined);
  assert.equal(result.feed.days[0].dhuhr.additional, undefined);
  assert.deepEqual(result.dropped.map((p) => p.path), ['/days/0/fajr', '/days/0/dhuhr/additional/0']);
  assert.equal(JSON.parse(text).days[0].fajr.iqamah, '05:30');
});

test('plainText makes a string one line, without controls or bidirectional formatting', () => {
  assert.equal(plainText('Eid prayer:\r\n7:00\tand 8:30'), 'Eid prayer: 7:00 and 8:30');
  assert.equal(plainText('Masjid \u202eRoon-la\u202c'), 'Masjid Roon-la');
  assert.equal(plainText('a\u2028b\u0085c\u0000d\u2066e\u2069'), 'a b cde');
  // Direction marks and joiners stay: Arabic and Urdu text needs them.
  assert.equal(plainText('\u0645\u0633\u062c\u062f\u200f \u061c12:30\u200e \u0646\u0645\u0627\u0632\u200c'), '\u0645\u0633\u062c\u062f\u200f \u061c12:30\u200e \u0646\u0645\u0627\u0632\u200c');
});

test('text a 0.2 feed allows is warned about and cleaned in the feed, but not in extensions', () => {
  const text = JSON.stringify({ ...JSON.parse(feed()), masjid: { name: 'Masjid \u202eX', timezone: 'America/New_York' }, 'x-sign': 'a\nb' });
  const result = checkFeed(text);
  assert.equal(result.accepted, true);
  assert.deepEqual(result.warnings.map((p) => [p.rule, p.path]), [['text-chars', '/masjid/name']]);
  assert.equal(result.feed.masjid.name, 'Masjid X');
  assert.equal(result.feed['x-sign'], 'a\nb');
});

test('a text warning names the item in the document, also after an earlier item is dropped', () => {
  const doc = JSON.parse(feed());
  doc.days[0].fajr = { adhan: '06:00', iqamah: '06:15', additional: [{ iqamah: '05:00', note: 'gone\u202e' }, { iqamah: '07:00', note: 'Hall \u202eB' }] };
  doc.jumuah = [{ date: '2026-12-10', khutbah: '13:00', note: 'Thursday\u202e' }, { date: '2026-12-11', khutbah: '13:00', note: 'Bring \u202ea mat' }];
  const result = checkFeed(JSON.stringify(doc));
  assert.deepEqual(result.dropped.map((p) => p.path), ['/days/0/fajr/additional/0', '/jumuah/0']);
  // The paths are the document's, and a dropped item gets no warning: it is not checked further (SPEC 4.3).
  assert.deepEqual(result.warnings.filter((p) => p.rule === 'text-chars').map((p) => p.path),
    ['/days/0/fajr/additional/1/note', '/jumuah/1/note']);
  assert.equal(result.feed.days[0].fajr.additional[0].note, 'Hall B');
  assert.equal(result.feed.jumuah[0].note, 'Bring a mat');
});

test('a message never carries characters of the document that hide or reorder text', () => {
  const version = '0.2\u202e1.0 \u009b31m\u2028\ud83d\udd4c';
  const result = checkFeed(feed().replace('"openiqamah":"0.2"', JSON.stringify({ openiqamah: version }).slice(1, -1)));
  assert.equal(result.version, version);
  assert.equal(result.rejected.message, String.raw`No schema for version "0.2\u202e1.0 \u009b31m\u2028\ud83d\udd4c".`);
  assert.equal(checkFeed(feed().replace('"openiqamah":"0.2",', '')).rejected.message, 'No schema for version null.');
});

test('the draft version is read only when asked for', () => {
  const draft = feed().replace('"openiqamah":"0.2"', '"openiqamah":"0.3"');
  assert.match(checkFeed(draft).rejected.message, /draft/);
  assert.equal(checkFeed(draft, { draft: true }).accepted, true);
  assert.equal(oldestVersion(draft), '0.2'); // never the draft
});

test('a version named like a property of every object is unknown', () => {
  for (const version of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const result = checkFeed(feed().replace('"openiqamah":"0.2"', JSON.stringify({ openiqamah: version }).slice(1, -1)));
    assert.equal(result.accepted, false, version);
    assert.equal(result.rejected.rule, 'schema-valid', version);
  }
});

test('a string with a byte order mark, or over 1 MiB, is rejected', () => {
  assert.equal(checkFeed('﻿' + feed()).rejected.rule, 'json-utf8');
  assert.equal(checkFeed(feed() + ' '.repeat(1_048_576)).rejected.rule, 'size-limit');
  assert.equal(checkFeed('[]').rejected.rule, 'schema-valid');
  assert.equal(checkFeed('null').rejected.rule, 'schema-valid');
});
