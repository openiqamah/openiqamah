// Runs every case of the conformance suite (conformance/README.md) against the built library.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkFeed, jumuahOn, resolveTime, TZDB_VERSION } from '../dist/index.js';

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

// Released versions, then the draft, which the suite reads too (README: Running a case).
const VERSIONS = ['0.1', '0.2', '0.3'];

function run(c, bytes) {
  const result = checkFeed(bytes, { ...(c.now ? { now: c.now } : {}), draft: true });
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
  for (const [date, want] of Object.entries(c.jumuah ?? {})) {
    const jumuah = jumuahOn(result, date);
    assert.deepEqual(jumuah.status === 'held' ? jumuah.entries.map((j) => j.khutbah) : [], want, `Jumu'ah on ${date}`);
  }
}

test('the library uses the suite\'s time zone list', () => assert.equal(TZDB_VERSION, manifest.tzdb.version));

test('every version the suite uses is one the test knows', () => {
  for (const c of manifest.cases) assert.ok(VERSIONS.includes(c.version), c.id);
});

for (const c of manifest.cases) {
  test(`${c.id} (${c.rule}: ${c.outcome})`, () => run(c, bytesOf(c)));
  // A feed of one version reads the same as a later version (SPEC 7), except for text 0.3 forbids (text-chars).
  if (c.outcome === 'reject' || c.rule === 'text-chars') continue;
  for (const later of VERSIONS.slice(VERSIONS.indexOf(c.version) + 1)) {
    test(`${c.id}, declared as ${later}`, () => {
      const text = bytesOf(c).toString('utf8');
      assert.ok(text.includes(`"openiqamah": "${c.version}"`));
      run(c, Buffer.from(text.replace(`"openiqamah": "${c.version}"`, `"openiqamah": "${later}"`)));
    });
  }
}
