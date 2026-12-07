// Smoke test of openiqamah.org, or of a Cloudflare Pages preview of it, in a real browser.
//   node test/site.mjs https://<preview>.openiqamah.pages.dev
// Uses Chrome (CHROME_PATH, or Playwright's "chrome" channel). Checks that:
//   - every page loads with no console error, script error or Content Security Policy violation, and is sent with
//     Cache-Control: no-transform, so that Cloudflare adds nothing to it (such as its Web Analytics script);
//   - the tool pages get exactly one CSP, from the header, with Trusted Types enforced;
//   - the validator reaches the expected outcome for every conformance case, uploaded as bytes;
//   - pasting, fetching and the CSV converter work.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const base = new URL(process.argv[2] ?? '').origin;
const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const manifestPath = join(repo, 'conformance', 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
// Without a `now`, a case says nothing about coverage; the validator always checks it, so those warnings are ignored.
const COVERAGE = new Set(['feed-ended', 'days-coverage']);
const BEFORE_EVERY_CASE = '2026-01-01T00:00:00Z';

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
const failures = [];
let checks = 0;

function expect(what, fn) {
  checks++;
  try {
    fn();
  } catch (e) {
    failures.push(`${what}: ${e.message.split('\n')[0]}`);
  }
}

/** Opens a page and records every error it reports. */
async function open(path) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP violation: ${e.violatedDirective} blocked ${e.blockedURI || 'inline code'}`);
    });
  });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  const response = await page.goto(base + path, { waitUntil: 'load' });
  expect(`${path} answers 200`, () => assert.equal(response?.status(), 200));
  expect(`${path} is sent with no-transform, so nothing is added to it on the way`, () =>
    assert.match(response?.headers()['cache-control'] ?? '', /(^|,)\s*no-transform\s*(,|$)/));
  const csp = (await response.headersArray()).filter((h) => h.name.toLowerCase() === 'content-security-policy');
  return { page, context, errors, csp: csp.map((h) => h.value) };
}

async function close(path, { context, errors }) {
  expect(`${path} has no errors`, () => assert.deepEqual(errors, []));
  await context.close();
}

function toolPolicy(path, csp) {
  expect(`${path} has one CSP, which enforces Trusted Types`, () => {
    assert.equal(csp.length, 1, `got ${JSON.stringify(csp)}`);
    assert.doesNotMatch(csp[0], /,/);
    assert.match(csp[0], /script-src 'self'/);
    assert.match(csp[0], /require-trusted-types-for 'script'/);
  });
}

/**
 * Does `action`, then waits for the page's status line to report the result. Records a failure, with what the page
 * says instead, unless it starts with `text`.
 */
async function act(page, action, text) {
  await page.locator('#status').evaluate((e) => { e.textContent = ''; });
  await action();
  await page.waitForFunction(() => {
    const said = document.getElementById('status')?.textContent ?? '';
    return said !== '' && !said.startsWith('Fetching');
  }, null, { timeout: 15_000 }).catch(() => {});
  const said = (await page.locator('#status').textContent()) ?? '';
  if (said.startsWith(text)) return true;
  expect(`waiting for "${text}"`, () => assert.fail(`the page says: ${said || 'nothing'}`));
  return false;
}

async function report(page) {
  return page.evaluate(() => {
    const section = document.querySelector('#report section');
    const items = (kind) => [...document.querySelectorAll(`#report li[data-kind="${kind}"]`)]
      .map((li) => ({ rule: li.dataset.rule, path: li.dataset.path }));
    return {
      outcome: section?.dataset.outcome,
      rejected: items('rejected')[0]?.rule,
      dropped: items('dropped').map((p) => p.path).sort(),
      warnings: items('warning').map((p) => p.rule),
      http: items('http').map((p) => p.rule),
      instants: [...document.querySelectorAll('#report tr[data-utc]')].map((tr) => tr.dataset.utc),
    };
  });
}

// The landing page links to the tools.
{
  const opened = await open('/');
  for (const path of ['/validator/', '/convert/', '/publish/', '/directory.json']) {
    const links = await opened.page.locator(`a[href="${path}"]`).count();
    expect(`/ links to ${path}`, () => assert.ok(links));
  }
  // The directory is JSON that apps can read from a browser.
  const directory = await opened.page.request.get(`${base}/directory.json`);
  const listed = await directory.json().catch(() => undefined);
  expect('/directory.json is readable cross-origin', () => {
    assert.equal(directory.headers()['access-control-allow-origin'], '*');
    assert.ok(Array.isArray(listed?.websites));
  });
  await close('/', opened);
}

// The validator, on every conformance case.
{
  const opened = await open('/validator/');
  const { page } = opened;
  toolPolicy('/validator/', opened.csp);
  await page.locator('details summary').click();
  for (const c of manifest.cases) {
    let bytes = readFileSync(join(dirname(manifestPath), c.file));
    if (c.pad) bytes = Buffer.concat([bytes, Buffer.alloc(c.pad - bytes.length, ' ')]);
    const name = `${c.id.replace('/', '-')}.json`;
    await page.locator('#now').fill(c.now ?? BEFORE_EVERY_CASE);
    const upload = () => page.locator('#file').setInputFiles({ name, mimeType: 'application/json', buffer: bytes });
    if (!(await act(page, upload, `Checked ${name}.`))) continue;
    const got = await report(page);
    const warnings = c.now ? got.warnings : got.warnings.filter((r) => !COVERAGE.has(r));
    const outcome = got.outcome === 'warn' && !warnings.length ? 'accept' : got.outcome;
    expect(c.id, () => {
      assert.equal(outcome, c.outcome, `outcome ${got.outcome}`);
      if (c.outcome === 'reject') assert.equal(got.rejected, c.rule);
      if (c.outcome === 'drop') assert.deepEqual(got.dropped, [...c.drop].sort());
      if (c.outcome === 'warn') assert.deepEqual([...new Set(warnings)], [c.rule]);
      if (c.outcome !== 'reject' && c.outcome !== 'warn') assert.deepEqual(warnings, []);
      for (const [pointer, instant] of Object.entries(c.instants ?? {})) {
        assert.ok(got.instants.includes(instant), `${pointer} at ${instant} is in the times table`);
      }
    });
  }

  // Pasting.
  await page.locator('#feed').fill(readFileSync(join(repo, 'site', 'examples', 'minimal.json'), 'utf8'));
  if (await act(page, () => page.locator('#check').click(), 'Checked the pasted feed.')) {
    const pasted = await report(page);
    expect('a pasted feed is usable', () => assert.notEqual(pasted.outcome, 'reject'));
  }

  // Fetching, from this site: the browser reads it, and checks how it is served. The page fetches https:// only.
  if (base.startsWith('https:')) {
    const url = `${base}/examples/full.json`;
    await page.locator('#url').fill(url);
    if (await act(page, () => page.locator('#fetch').click(), `Checked ${url}`)) {
      const fetched = await report(page);
      expect('a fetched feed is checked', () => {
        assert.notEqual(fetched.outcome, 'reject');
        assert.ok(!fetched.http.includes('media-type'), 'served as application/json');
      });
    }
  }
  await close('/validator/', opened);
}

// The converter: 20 days from today, with Isha after midnight.
{
  const opened = await open('/convert/');
  const { page } = opened;
  toolPolicy('/convert/', opened.csp);
  const lines = ['day,fajr_athan,fajr_iqama,sunrise,dhuhr_athan,dhuhr_iqama,asr_athan,asr_iqama,maghrib_athan,maghrib_iqama,isha_athan,isha_iqama'];
  for (let i = 0; i < 20; i++) {
    const day = new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10);
    lines.push(`${day},05:49,06:15,07:11,11:52,12:30,14:20,14:45,16:31,16:36,23:50,00:15`);
  }
  await page.locator('#csv').fill(lines.join('\n'));
  await page.locator('#name').fill('Smoke Test Masjid');
  await page.locator('#timezone').fill('America/New_York');
  await page.locator('#jumuah').fill('13:15, 14:15');
  await act(page, () => page.locator('#convert').click(), 'Made a feed with 20 dates.');
  const converted = await report(page);
  const feed = JSON.parse(await page.locator('#output').inputValue());
  expect('the converter makes a valid feed', () => {
    assert.equal(converted.outcome, 'accept');
    assert.equal(feed.openiqamah, '0.2');
    assert.equal(feed.days.at(-1).isha.iqamah, '24:15');
    assert.deepEqual(feed.jumuah, [{ khutbah: '13:15' }, { khutbah: '14:15' }]);
  });
  await close('/convert/', opened);
}

// The publishing guide is static.
await close('/publish/', await open('/publish/'));

await browser.close();
for (const f of failures) console.error(`not ok - ${f}`);
console.log(`${checks - failures.length} of ${checks} checks passed on ${base}`);
process.exitCode = failures.length ? 1 : 0;
