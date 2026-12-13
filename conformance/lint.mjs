// Checks the conformance suite itself: the manifest against SPEC.md, the case files and the schemas.
// It does not run the cases' semantic rules: an implementation does that (see README.md).
// Run from anywhere: node conformance/lint.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const errors = [];
const fail = (message) => errors.push(message);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

// Rules: Appendix A of SPEC.md, and every [`id`] in the text before it.
const spec = readFileSync(join(root, 'SPEC.md'), 'utf8');
const appendixAt = spec.indexOf('## Appendix A. Rules');
if (appendixAt < 0) throw new Error('SPEC.md has no "## Appendix A. Rules"');
const rules = new Map();
for (const [, id, appliesTo, outcome] of spec.slice(appendixAt).matchAll(/^\| `([a-z0-9-]+)` +\| [0-9.]+ +\| (\w+) +\| (\w*) +\|$/gm)) {
  if (rules.has(id)) fail(`Appendix A lists ${id} twice`);
  rules.set(id, { appliesTo, outcome });
}
const inText = new Set([...spec.slice(0, appendixAt).matchAll(/\[`([a-z0-9-]+)`\]/g)].map((m) => m[1]));
for (const id of inText) if (!rules.has(id)) fail(`SPEC.md uses [${id}], which Appendix A does not list`);
for (const id of rules.keys()) if (!inText.has(id)) fail(`Appendix A lists ${id}, which SPEC.md does not use`);

// The manifest's own shape.
const ajv = new Ajv2020({ strict: true, allErrors: true });
const manifest = readJson(join(here, 'manifest.json'));
const validManifest = ajv.compile(readJson(join(here, 'manifest.schema.json')));
if (!validManifest(manifest)) fail(`manifest.json: ${ajv.errorsText(validManifest.errors)}`);

// The schema of each version, oldest first: the released ones, then the draft.
const schemas = { '0.1': 'site/schema/0.1.json', '0.2': 'site/schema/0.2.json', '0.3': 'site/draft/0.3.json' };
const versions = Object.keys(schemas);
const validators = Object.fromEntries(
  Object.entries(schemas).map(([version, path]) => [version, ajv.compile(readJson(join(root, path)))]),
);
// A released schema is not a draft: CONTRIBUTING's release steps remove the word from its title and description.
for (const [version, path] of Object.entries(schemas)) {
  if (path.startsWith('site/schema/') && /draft(?!\/2020-12\/schema)/i.test(readFileSync(join(root, path), 'utf8'))) {
    fail(`${path} is released, but still calls itself a draft`);
  }
}

const names = readFileSync(join(here, manifest.tzdb.names), 'utf8').split('\n').filter(Boolean);
if (names.join('\n') !== [...new Set(names)].sort().join('\n')) fail(`${manifest.tzdb.names} must be sorted and unique`);

// Every name is one a feed can use: the newest schema accepts them all. The schemas of 0.1 and 0.2 refuse ten, which
// SPEC 3.3 lists: the text and the schemas must say the same.
const zonePattern = (version) => new RegExp(readJson(join(root, schemas[version])).$defs.masjid.properties.timezone.pattern, 'u');
const olderRefuse = ['CST6CDT', 'EST5EDT', 'GB-Eire', 'GMT+0', 'GMT-0', 'GMT0', 'MST7MDT', 'NZ-CHAT', 'PST8PDT', 'W-SU'];
for (const version of versions) {
  const refused = names.filter((name) => !zonePattern(version).test(name) || name.length > 64);
  const expected = version === '0.1' || version === '0.2' ? olderRefuse : [];
  if (refused.join(' ') !== expected.join(' ')) {
    fail(`the ${version} schema refuses these names of ${manifest.tzdb.names}: ${refused.join(', ') || 'none'}; expected ${expected.join(', ') || 'none'}`);
  }
}
for (const name of olderRefuse) if (!spec.includes(`\`${name}\``)) fail(`SPEC.md does not say that 0.1 and 0.2 refuse ${name}`);

// Rules a schema validator can't see: the document has to be parsed byte by byte.
const parseRules = new Set(['json-utf8', 'json-ijson']);
const pointer = (doc, path) =>
  path.slice(1).split('/').reduce((node, key) => (node == null ? undefined : node[key.replace(/~1/g, '/').replace(/~0/g, '~')]), doc);

const ids = new Set();
const used = new Set();
for (const c of manifest.cases ?? []) {
  const where = `case ${c.id}`;
  if (ids.has(c.id)) fail(`${where}: duplicate id`);
  ids.add(c.id);
  const file = join(here, c.file);
  used.add(relative(here, file));
  if (c.file.startsWith('cases/') && c.file !== `cases/${c.id}.json`) fail(`${where}: file should be cases/${c.id}.json`);
  if (!c.id.startsWith(`${c.version}/`)) fail(`${where}: id should start with its version, ${c.version}/`);
  if (!(c.version in schemas)) fail(`${where}: no schema for version ${c.version}`);

  const rule = rules.get(c.rule);
  if (!rule) { fail(`${where}: rule ${c.rule} is not in SPEC.md Appendix A`); continue; }
  if (rule.appliesTo !== 'document') fail(`${where}: rule ${c.rule} applies to the ${rule.appliesTo}, not a document`);
  if (c.outcome !== 'accept' && c.outcome !== rule.outcome) fail(`${where}: ${c.rule}'s outcome is ${rule.outcome || 'none'}, not ${c.outcome}`);
  if (c.pad !== undefined && c.rule !== 'size-limit') fail(`${where}: only size-limit cases are padded`);
  if (['feed-ended', 'days-coverage'].includes(c.rule) && !c.now) fail(`${where}: ${c.rule} needs "now"`);
  if (rule.outcome === 'instants' && !c.instants) fail(`${where}: a ${c.rule} case needs "instants"`);
  if (rule.outcome === 'jumuah' && !c.jumuah) fail(`${where}: a ${c.rule} case needs "jumuah"`);
  for (const date of Object.keys(c.jumuah ?? {})) {
    const day = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date || day.getUTCDay() !== 5) fail(`${where}: ${date} is not a Friday`);
  }

  const validate = validators[c.version];
  if (!validate) { fail(`${where}: no schema for version ${c.version}: add it to "schemas" in this file`); continue; }

  let raw;
  try { raw = readFileSync(file); } catch { fail(`${where}: ${c.file} does not exist`); continue; }
  // A document that a parse rule rejects may not be JSON at all. One that it accepts is checked like any other.
  if (parseRules.has(c.rule) && c.outcome === 'reject') continue;
  let doc;
  try { doc = JSON.parse(raw.toString('utf8')); } catch (e) { fail(`${where}: not JSON: ${e.message}`); continue; }

  const shouldFail = c.rule === 'schema-valid' && c.outcome === 'reject';
  if (validate(doc) === shouldFail) {
    fail(`${where}: the ${c.version} schema ${shouldFail ? 'accepts' : 'rejects'} it${shouldFail ? '' : `: ${ajv.errorsText(validate.errors)}`}`);
  }
  for (const path of [...(c.drop ?? []), ...Object.keys(c.instants ?? {})]) {
    if (pointer(doc, path) === undefined) fail(`${where}: ${path} is not in the document`);
  }
  // Each version reads every earlier version's feed (SPEC 7): the same document, declaring a later version, is valid
  // against that version's schema. Text that 0.3 forbids (text-chars) is the one exception.
  if (c.outcome !== 'reject' && c.rule !== 'text-chars') {
    for (const later of versions.slice(versions.indexOf(c.version) + 1)) {
      if (!validators[later]({ ...doc, openiqamah: later })) {
        fail(`${where}: as ${later}, the ${later} schema rejects it: ${ajv.errorsText(validators[later].errors)}`);
      }
    }
  }
}

for (const [id, rule] of rules) {
  if (rule.appliesTo === 'document' && !manifest.cases.some((c) => c.rule === id)) fail(`rule ${id} has no case`);
}
for (const version of Object.keys(schemas)) {
  for (const outcome of ['accept', 'reject']) {
    if (!manifest.cases.some((c) => c.version === version && c.outcome === outcome)) fail(`no ${outcome} case for ${version}`);
  }
}
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
for (const file of walk(join(here, 'cases'))) {
  if (!used.has(relative(here, file))) fail(`${relative(root, file)} is not in the manifest`);
}

if (errors.length) {
  for (const e of errors) console.error(`::error::${e}`);
  process.exit(1);
}
console.log(`${manifest.cases.length} cases, ${rules.size} rules: the suite is consistent with SPEC.md and the schemas.`);
