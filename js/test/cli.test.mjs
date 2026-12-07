// The command line: output, exit status and --json.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

test('usage errors and unreadable files: exit 2', () => {
  assert.equal(run().status, 2);
  assert.equal(run('check', 'x').status, 2);
  assert.equal(run('validate', 'x.json', '--now', 'yesterday').status, 2);
  assert.equal(run('validate', join(cases, 'no-such-file.json')).status, 2);
  assert.equal(run('validate', 'http://example.org/feed.json').status, 2);
});
