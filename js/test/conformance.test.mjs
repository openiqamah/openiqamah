// Runs every case of the conformance suite (conformance/README.md) against the built library.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkFeed, resolveTime, TZDB_VERSION } from '../dist/index.js';

const suite = join(dirname(fileURLToPath(import.meta.url)), '../../conformance');
const manifest = JSON.parse(readFileSync(join(suite, 'manifest.json'), 'utf8'));

function bytesOf(c) {
  const raw = readFileSync(join(suite, c.file));
  if (c.pad === undefined) return raw;
  const padded = Buffer.alloc(c.pad, 0x20);
  raw.copy(padded);
  return padded;
}

const pointer = (doc, path) => path.slice(1).split('/').reduce((node, key) => node?.[key], doc);
const pointerDate = (doc, path) => pointer(doc, path.split('/').slice(0, 3).join('/')).date;

function run(c, bytes) {
  const result = checkFeed(bytes, c.now ? { now: c.now } : {});
  const rules = (problems) => [...new Set(problems.map((p) => p.rule))].sort();
  switch (c.outcome) {
    case 'reject':
      assert.equal(result.accepted, false, 'should be rejected');
      assert.equal(result.rejected.rule, c.rule);
      return;
    case 'drop':
      assert.equal(result.accepted, true, `rejected: ${result.rejected?.message}`);
      assert.deepEqual(result.dropped.map((p) => p.path).sort(), [...c.drop].sort());
      assert.deepEqual(rules(result.warnings), []);
      break;
    case 'warn':
      assert.equal(result.accepted, true, `rejected: ${result.rejected?.message}`);
      assert.deepEqual(result.dropped, []);
      assert.deepEqual(rules(result.warnings), [c.rule]);
      break;
    case 'accept':
      assert.equal(result.accepted, true, `rejected: ${result.rejected?.message}`);
      assert.deepEqual(result.dropped, []);
      assert.deepEqual(result.warnings, []);
      break;
  }
  const doc = JSON.parse(bytes.toString('utf8'));
  for (const [path, want] of Object.entries(c.instants ?? {})) {
    const at = resolveTime(pointerDate(doc, path), pointer(doc, path), doc.masjid.timezone);
    assert.equal(at.toISOString().replace('.000Z', 'Z'), want, path);
  }
}

test('the library uses the suite\'s time zone list', () => assert.equal(TZDB_VERSION, manifest.tzdb.version));

for (const c of manifest.cases) {
  test(`${c.id} (${c.rule}: ${c.outcome})`, () => run(c, bytesOf(c)));
  if (c.version === '0.1' && c.outcome !== 'reject') {
    test(`${c.id}, declared as 0.2`, () => {
      const bytes = Buffer.from(bytesOf(c).toString('utf8').replace('"openiqamah": "0.1"', '"openiqamah": "0.2"'));
      run(c, bytes);
    });
  }
}
