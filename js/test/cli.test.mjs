// The command line: output, exit status and --json.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '../dist/cli.js');
const cases = join(here, '../../conformance/cases');
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('a valid feed: exit 0, with warnings shown', () => {
  const r = run('validate', join(cases, '0.2/coverage-short.json'), '--now', '2026-12-10T12:00:00Z');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /valid \(version 0\.2\)/);
  assert.match(r.stdout, /warning \[days-coverage\]/);
});

test('a rejected feed: exit 1, with the rule', () => {
  const r = run('validate', join(cases, '0.2/days-out-of-order.json'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /rejected/);
  assert.match(r.stdout, /\[days-order\]/);
});

test('dropped items: exit 1', () => {
  const r = run('validate', join(cases, '0.2/jumuah-not-friday.json'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /dropped \[jumuah-friday\] \/jumuah\/1/);
});

test('--json', () => {
  const r = run('validate', join(cases, '0.2/minimal.json'), '--json', '--now', '2026-12-10T12:00:00Z');
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.accepted, true);
  assert.equal(out.oldestVersion, '0.1');
  assert.equal(out.feed, undefined);
});

test('nothing from the feed reaches the terminal as a control character', () => {
  const folder = mkdtempSync(join(tmpdir(), 'openiqamah-'));
  const file = join(folder, 'feed.json');
  writeFileSync(file, '{"openiqamah":"0.2\\u202e1.0 \\u009b31m\\u2028\\u001b[2J\\n/tmp/x: valid","masjid":{"name":"x","timezone":"UTC"},'
    + '"updatedAt":"2026-12-07T15:00:00Z","days":[{"date":"2026-12-10"}]}');
  try {
    for (const args of [['validate', file], ['validate', file, '--json']]) {
      const r = run(...args);
      assert.equal(r.status, 1);
      assert.doesNotMatch(r.stdout, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
      assert.match(r.stdout, /0\.2\\+u202e1\.0 \\+u009b31m/);
    }
    assert.equal(JSON.parse(run('validate', file, '--json').stdout).version, '0.2\u202e1.0 \u009b31m\u2028\u001b[2J\n/tmp/x: valid');
    assert.equal(run('validate', file).stdout.trimEnd().split('\n').length, 2);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('usage errors and unreadable files: exit 2', () => {
  assert.equal(run().status, 2);
  assert.equal(run('check', 'x').status, 2);
  assert.equal(run('validate', 'x.json', '--now', 'yesterday').status, 2);
  assert.equal(run('validate', join(cases, 'no-such-file.json')).status, 2);
  assert.equal(run('validate', 'http://example.org/feed.json').status, 2);
});

test('output larger than a pipe holds arrives whole', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openiqamah-'));
  try {
    const file = join(dir, 'many.json');
    writeFileSync(file, JSON.stringify({
      openiqamah: '0.2', masjid: { name: 'M', timezone: 'UTC' }, updatedAt: '2026-12-07T15:00:00Z',
      days: [{ date: '2026-12-10' }], special: Array.from({ length: 3000 }, () => ({ d: 1 })),
    }));
    const r = spawnSync(process.execPath, [cli, 'validate', file, '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r.status, 1);
    assert.ok(r.stdout.length > 500_000, String(r.stdout.length));
    assert.ok(JSON.parse(r.stdout).schemaErrors.length > 3000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--now takes an RFC 3339 time, and nothing looser', () => {
  const file = join(cases, '0.2/minimal.json');
  for (const now of ['2026-12-10T12:00:00Z', '2026-12-10t12:00:00.5-05:00']) assert.equal(run('validate', file, '--now', now).status, 0, now);
  for (const now of ['December 10, 2026', '2026-12-10', '2026-12-10T12:00:00', '2026-02-30T12:00:00Z', '10000-01-01T00:00:00Z']) {
    const r = run('validate', file, '--now', now);
    assert.equal(r.status, 2, now);
    assert.match(r.stderr, /Usage/);
  }
  // The last day of the calendar is a day later in Kiritimati: a usage error, not a stack trace.
  const dir = mkdtempSync(join(tmpdir(), 'openiqamah-'));
  try {
    const file = join(dir, 'east.json');
    writeFileSync(file, JSON.stringify({ openiqamah: '0.2', masjid: { name: 'M', timezone: 'Pacific/Kiritimati' },
      updatedAt: '2026-12-07T15:00:00Z', days: [{ date: '2026-12-10' }] }));
    const r = run('validate', file, '--now', '9999-12-31T12:00:00Z');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /^--now: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
