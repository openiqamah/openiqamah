// The SalahAPI 1.0 CSV converter (SPEC §8).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFeed, fromSalahApi, parseCsv } from '../dist/index.js';

const masjid = { name: 'Test Masjid', timezone: 'America/New_York' };
const HEADER = 'day,fajr_athan,fajr_iqama,sunrise,dhuhr_athan,dhuhr_iqama,asr_athan,asr_iqama,maghrib_athan,maghrib_iqama,isha_athan,isha_iqama';

test('parseCsv reads quoted fields, doubled quotes, CRLF and a byte order mark', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n\n"multi\nline",\n'), [
    ['a', 'b'], ['x, y', 'say "hi"'], ['multi\nline', ''],
  ]);
  assert.deepEqual(parseCsv('a,b'), [['a', 'b']]);
  assert.throws(() => parseCsv('a,"b\n'), SyntaxError);
});

test('the SalahAPI sample converts to a feed that checks clean, as 0.1', () => {
  const csv = `${HEADER}
2025-01-01,06:02,06:15,07:20,12:12,12:30,14:44,15:00,16:44,16:54,18:04,18:15
2025-01-02,06:02,06:15,07:20,12:13,12:30,14:45,15:00,16:45,16:55,18:05,18:15
`;
  const { feed, problems } = fromSalahApi(csv, { masjid, updatedAt: '2025-01-01T00:00:00Z' });
  assert.deepEqual(problems, []);
  assert.equal(feed.openiqamah, '0.1');
  assert.deepEqual(feed.days[0], {
    date: '2025-01-01', sunrise: '07:20',
    fajr: { adhan: '06:02', iqamah: '06:15' }, dhuhr: { adhan: '12:12', iqamah: '12:30' },
    asr: { adhan: '14:44', iqamah: '15:00' }, maghrib: { adhan: '16:44', iqamah: '16:54' },
    isha: { adhan: '18:04', iqamah: '18:15' },
  });
  const result = checkFeed(JSON.stringify(feed));
  assert.equal(result.accepted, true);
  assert.deepEqual([result.dropped, result.warnings], [[], []]);
});

test('12-hour times, seconds, and Isha after midnight, which needs 0.2', () => {
  const csv = `${HEADER}
2026-06-21,3:10:00 AM,3:30:00 AM,5:15 am,1:05 PM,1:30 PM,6:20 PM,6:45 PM,9:20 PM,9:25 PM,11:50 PM,12:15 AM
`;
  const { feed, problems } = fromSalahApi(csv, { masjid, updatedAt: '2026-06-01T00:00:00Z' });
  assert.deepEqual(problems, []);
  assert.equal(feed.openiqamah, '0.2');
  assert.deepEqual(feed.days[0].fajr, { adhan: '03:10', iqamah: '03:30' });
  assert.equal(feed.days[0].sunrise, '05:15');
  assert.deepEqual(feed.days[0].isha, { adhan: '23:50', iqamah: '24:15' });
  const result = checkFeed(JSON.stringify(feed));
  assert.deepEqual([result.accepted, result.dropped, result.warnings], [true, [], []]);
});

test('date formats, missing cells, sorting and leaving out past dates', () => {
  const csv = 'Day,Fajr_Iqama,Isha_Athan\n02/12/2026,06:00,\n1/12/2026,06:01,19:00\n30/11/2026,05:59,\n';
  const { feed, problems } = fromSalahApi(csv, { masjid, dateFormat: 'DD/MM/YYYY', from: '2026-12-01' });
  assert.deepEqual(problems, []);
  assert.deepEqual(feed.days.map((d) => d.date), ['2026-12-01', '2026-12-02']);
  assert.deepEqual(fromSalahApi('day,fajr_iqama\n12/31/2026,06:00\n', { masjid, dateFormat: 'MM/DD/YYYY' }).feed.days[0].date, '2026-12-31');
  assert.deepEqual(feed.days[0], { date: '2026-12-01', fajr: { iqamah: '06:01' } }, 'an adhan without an iqamah is left out');
});

test('problems are reported by line, and bad rows and cells are left out', () => {
  const csv = `${HEADER}
2026-02-30,06:00,06:15,,,,,,,,,
2026-03-01,06:00,6.15,,,,,,,,,
2026-03-01,06:00,06:15,,,,,,,,,
2026-03-02,06:00,06:15,25:00,,,,,,,,
`;
  const { feed, problems } = fromSalahApi(csv, { masjid });
  assert.deepEqual(problems, [
    'Line 2: "2026-02-30" is not a date written YYYY-MM-DD.',
    'Line 3: fajr_iqama "6.15" is not a time.',
    'Line 4: 2026-03-01 is already on an earlier line.',
    'Line 5: sunrise "25:00" is after midnight, which only Maghrib and Isha can be.',
  ]);
  assert.deepEqual(feed.days, [{ date: '2026-03-01' }, { date: '2026-03-02', fajr: { adhan: '06:00', iqamah: '06:15' } }]);
});

test('without a day column, or without rows, nothing is converted', () => {
  assert.deepEqual(fromSalahApi('date,fajr_iqama\n2026-01-01,06:00\n', { masjid }).problems, [
    'Line 1: there is no "day" column. Is the first line the column names?', 'No dates to publish.',
  ]);
  assert.deepEqual(fromSalahApi('', { masjid }).problems, ['No dates to publish.']);
});

test('at most 400 dates are kept', () => {
  const lines = [HEADER];
  for (let i = 0; i < 401; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    lines.push(`${d},05:00,05:30,,,,,,,,,`);
  }
  const { feed, problems } = fromSalahApi(lines.join('\n'), { masjid });
  assert.equal(feed.days.length, 400);
  assert.deepEqual(problems, ['A feed holds at most 400 dates; only the first 400 are kept.']);
});

test('Jumu\'ah and calculation are passed through', () => {
  const { feed } = fromSalahApi(`${HEADER}\n2026-12-11,06:00,06:15,,,,,,,,,\n`, {
    masjid, jumuah: [{ khutbah: '13:15', iqamah: '13:30' }], calculation: { method: 'ISNA', asr: 'standard' },
  });
  assert.deepEqual(feed.jumuah, [{ khutbah: '13:15', iqamah: '13:30' }]);
  assert.deepEqual(feed.calculation, { method: 'ISNA', asr: 'standard' });
  assert.equal(checkFeed(JSON.stringify(feed)).accepted, true);
});
