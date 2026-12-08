// Unit tests for the parser, times and schedule helpers, beyond what the conformance suite covers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkFeed, congregationsOn, decodeUtf8, isRealDate, jumuahOn, JsonError, minutes, nextCongregation, oldestVersion,
  parseIJson, plainText, resolveTime,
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
  const both = checkFeed(feed({ jumuah: [{ khutbah: '12:30' }, { date: '2026-12-25', khutbah: null }, { date: '2026-12-25', khutbah: '13:00' }] }));
  assert.deepEqual(jumuahOn(both, '2026-12-25'), { status: 'unknown' });
  assert.equal(jumuahOn(both, '2026-12-18').status, 'held');
  assert.equal(congregationsOn(both, '2026-12-25').length, 0);
});

test('nextCongregation finds tonight\'s late Isha from yesterday\'s entry', () => {
  const result = checkFeed(feed());
  const next = nextCongregation(result, new Date('2026-12-11T05:00:00Z'));
  assert.equal(`${next.name} ${next.date} ${next.time}`, 'isha 2026-12-10 24:10');
  assert.equal(nextCongregation(result, new Date('2027-01-01T00:00:00Z')), undefined);
});

test("nextCongregation: the regular Jumu'ah, a cancelled Friday, and a date far in the future", () => {
  const result = checkFeed(feed({ days: [{ date: '2026-12-10', fajr: { iqamah: '06:15' } }] }));
  // After the last day, Fridays up to the feed's last date have the regular Jumu'ah, except the cancelled one.
  let next = nextCongregation(result, new Date('2026-12-17T00:00:00Z'));
  assert.equal(`${next.kind} ${next.date} ${next.time}`, 'jumuah 2026-12-18 12:30');
  assert.equal(nextCongregation(result, new Date('2026-12-19T00:00:00Z')), undefined);
  // A special prayer thousands of years ahead is found without walking every date to it.
  const far = checkFeed(feed({ jumuah: undefined, days: [{ date: '2026-12-10', fajr: { iqamah: '06:15' } }],
    special: [{ date: '9999-12-31', name: 'Far', times: ['10:00'] }] }));
  const started = performance.now();
  next = nextCongregation(far, new Date('2026-12-19T00:00:00Z'));
  assert.equal(`${next.kind} ${next.date}`, 'special 9999-12-31');
  assert.ok(performance.now() - started < 500);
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
