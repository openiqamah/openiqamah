// Tests for the directory checker and the renderer of its results.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkWebsite, lint } from './check.mjs';
import { code, readResults, render } from './render.mjs';

const file = (websites) => JSON.stringify({ description: 'x', websites });

test('lint: https origins only, sorted, each once', () => {
  assert.deepEqual(lint(file(['https://a.example', 'https://b.example.org'])).problems, []);
  for (const bad of [
    ['http://a.example'], ['https://a.example/'], ['https://a.example/feed.json'], ['https://a.example:8443'],
    ['https://1.2.3.4'], ['https://[::1]'], ['https://localhost'], ['https://A.example'], ['https://user@a.example'],
    ['not a url'], [5], ['https://a.example.'],
  ]) assert.equal(lint(file(bad)).problems.length, 1, JSON.stringify(bad));
  assert.match(lint(file(['https://b.example', 'https://a.example'])).problems[0], /sorted/);
  assert.match(lint(file(['https://a.example', 'https://a.example'])).problems[0], /sorted, each website once/);
  assert.match(lint('{"websites":[]}').problems[0], /exactly "description" and "websites"/);
  assert.match(lint('{').problems[0], /not JSON/);
  assert.match(lint('{"description":["x"],"websites":[]}').problems[0], /"description" must be text/);
});

test('code() keeps untrusted text inert: one line, no backticks, bounded', () => {
  assert.equal(code('@everyone `x` [a](https://evil.example)\n# h'), "`@everyone 'x' [a](https://evil.example) # h`");
  assert.equal(code('a\u2028b\u0000c'), '`a b c`');
  assert.equal(code('x'.repeat(500)).length, 202);
  assert.equal(code(''), '` `');
  // Nothing that reorders or hides text: a stranger's home page or feed supplies these strings.
  assert.equal(code('a\u202eb\u2066c\u200bd\u061ce\u200ff\ufeffg\u00adh'), '`abcdefgh`');
});

test('the scripts run when started through a symbolic link, or from a path with a space', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'openiqamah-directory-'));
  try {
    symlinkSync(here, join(dir, 'linked here'));
    const results = join(dir, 'results.json');
    writeFileSync(results, JSON.stringify({ format: 'openiqamah-directory-results/1', mode: 'new', results: [] }));
    const out = execFileSync(process.execPath, [join(dir, 'linked here', 'render.mjs'), results], { encoding: 'utf8' });
    assert.equal(out, 'No websites added.\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readResults refuses what is not results, and drops unknown fields', () => {
  assert.throws(() => readResults({ results: [] }), /Not directory check results/);
  const read = readResults({
    format: 'openiqamah-directory-results/1', mode: 'new', lint: [1, 'bad'], evil: '<script>',
    results: [{ website: 'https://a.example', ok: 'yes', via: 'elsewhere', outcome: 'pwned', extra: 1, problems: [{ rule: 'r', message: 'm', path: 3 }, 'x'] }, { ok: true }],
  });
  assert.deepEqual(read, {
    mode: 'new', lint: ['bad'],
    results: [{ website: 'https://a.example', ok: false, via: undefined, feed: undefined, outcome: undefined, ended: false, error: undefined, problems: [{ rule: 'r', path: '', message: 'm' }] }],
  });
  const markdown = render(readResults({ format: 'openiqamah-directory-results/1', results: [{ website: 'https://a.example', ok: false, error: '`@team` see [here](x)' }] }));
  assert.equal(markdown, "- ❌ `https://a.example`: no feed: `'@team' see [here](x)`\n");
  const many = readResults({
    format: 'openiqamah-directory-results/1',
    results: Array.from({ length: 500 }, (_, i) => ({ website: `https://m${i}.example`, ok: false, error: 'x'.repeat(300) })),
  });
  const long = render(many);
  assert.ok(long.length < 65_536, `${long.length} characters`);
  assert.match(long, /…and \d+ more\.\n$/);
  // More results than are kept: the failing ones are kept first, wherever they are in the list.
  const large = readResults({
    format: 'openiqamah-directory-results/1',
    results: Array.from({ length: 600 }, (_, i) => ({ website: `https://m${i}.example`, ok: i < 599, feed: 'https://x.example/f', outcome: i < 599 ? 'accept' : 'reject' })),
  });
  assert.equal(large.results.length, 500);
  assert.equal(render(large, { failingOnly: true }), '- ❌ `https://m599.example`: feed `https://x.example/f`, found at its well-known URL: rejected: apps will not use it\n');
});

// A local HTTPS server standing in for a masjid's website.
let server, port, ca, dir;
const routes = new Map();
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'openiqamah-directory-'));
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1', '-subj', '/CN=masjid.test',
    '-addext', 'subjectAltName=DNS:masjid.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
  ], { stdio: 'ignore' });
  ca = readFileSync(join(dir, 'cert.pem'));
  server = createServer({ key: readFileSync(join(dir, 'key.pem')), cert: ca }, (req, res) => {
    const route = routes.get(req.url);
    if (route) route(req, res);
    else res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve(); }));
});
after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
const local = () => ({ resolve: async () => ['127.0.0.1'], isAllowed: (a) => a === '127.0.0.1', ca });

test('checkWebsite finds the feed, checks it, and checks it names this website', async () => {
  const feed = JSON.parse(readFileSync(new URL('../site/examples/minimal.json', import.meta.url), 'utf8'));
  const serve = (body) => (req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const website = `https://masjid.test:${port}`;
  const now = new Date(`${feed.days[0].date}T12:00:00Z`);

  routes.set('/.well-known/iqamah.json', serve(feed));
  let r = await checkWebsite(website, now, local());
  assert.deepEqual([r.ok, r.via, r.feed], [true, 'well-known', `${website}/.well-known/iqamah.json`]);

  routes.set('/.well-known/iqamah.json', serve({ ...feed, masjid: { ...feed.masjid, website: 'https://elsewhere.example' } }));
  r = await checkWebsite(website, now, local());
  assert.ok(r.problems.some((p) => p.rule === 'verify-host'));

  // The list of problems is cut to 10. However many the feed has of its own, verify-host stays in it.
  const elsewhere = { ...feed.masjid, website: 'https://elsewhere.example' };
  const days = Array.from({ length: 20 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, maghrib: { iqamah: '04:37' } }));
  routes.set('/.well-known/iqamah.json', serve({ ...feed, masjid: elsewhere, days }));
  r = await checkWebsite(website, new Date('2026-12-01T12:00:00Z'), local());
  assert.deepEqual([r.ok, r.problems.length, r.problems[0].rule], [true, 10, 'verify-host']);
  assert.ok(r.problems.slice(1).every((p) => p.rule === 'late-times-written'), JSON.stringify(r.problems));

  // A feed with no date from today on is not usable: it fails, and the report says why.
  r = await checkWebsite(website, new Date('2027-06-01T12:00:00Z'), local());
  assert.deepEqual([r.ok, r.ended, r.outcome, r.problems[1].rule], [false, true, 'warn', 'feed-ended']);
  const ended = render(readResults({ format: 'openiqamah-directory-results/1', results: [r] }), { failingOnly: true });
  assert.match(ended, /^- ❌ .*: ended: it has no date from today on\n/);

  routes.set('/.well-known/iqamah.json', serve({ ...feed, days: [] }));
  r = await checkWebsite(website, now, local());
  assert.deepEqual([r.ok, r.outcome, r.problems[0].rule], [false, 'reject', 'schema-valid']);

  routes.delete('/.well-known/iqamah.json');
  r = await checkWebsite(website, now, local());
  assert.equal(r.ok, false);
  assert.match(r.error, /no rel="iqamah" link|home page could not be read/);
});
