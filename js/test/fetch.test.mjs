// Tests for the safe fetcher: which addresses are refused, and real HTTPS fetches from a local server.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { FetchError, NoFeedError, feedLinks, fetchFeed, findFeed, isPublicAddress } from '../dist/fetch.js';

test('isPublicAddress', () => {
  const allowed = ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '2002:808:808::1'];
  const refused = [
    '10.0.0.1', '172.16.5.4', '172.31.255.255', '192.168.1.1', '127.0.0.1', '127.255.0.1', '169.254.169.254',
    '100.64.1.1', '0.0.0.0', '255.255.255.255', '224.0.0.1', '198.18.0.1', '192.0.0.170',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd00:ec2::254', 'ff02::1', '2001:db8::1', '100::1', '3fff::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', '64:ff9b::10.0.0.1',
    '2002:7f00:1::', '2002:a9fe:a9fe::1', '::127.0.0.1', 'fe80::1%eth0', 'not-an-address', '1.2.3',
  ];
  for (const a of allowed) assert.equal(isPublicAddress(a), true, a);
  for (const a of refused) assert.equal(isPublicAddress(a), false, a);
});

const refusedBy = (rule) => (e) => e instanceof FetchError && e.rule === rule;

test('only https:// URLs without credentials', async () => {
  await assert.rejects(fetchFeed('http://example.org/.well-known/iqamah.json'), refusedBy('ssrf'));
  await assert.rejects(fetchFeed('https://user:pass@example.org/'), refusedBy('ssrf'));
  await assert.rejects(fetchFeed('file:///etc/passwd'), refusedBy('ssrf'));
});

test('a host that resolves to any private address is refused before connecting', async () => {
  for (const addresses of [['10.0.0.1'], ['93.184.215.14', '127.0.0.1'], ['::ffff:169.254.169.254']]) {
    await assert.rejects(fetchFeed('https://feed.test/', { resolve: async () => addresses }), refusedBy('ssrf'), addresses.join());
  }
  await assert.rejects(fetchFeed('https://169.254.169.254/latest/meta-data/'), refusedBy('ssrf'));
  await assert.rejects(fetchFeed('https://[::1]/'), refusedBy('ssrf'));
});

// A local HTTPS server with a throwaway certificate for feed.test and other.test.
let server, port, ca, dir;
const routes = new Map();
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'openiqamah-'));
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1', '-subj', '/CN=feed.test',
    '-addext', 'subjectAltName=DNS:feed.test,DNS:other.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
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

// Both test hosts "resolve" to the local server, which only these tests may reach.
const local = (extra = {}) => ({ resolve: async () => ['127.0.0.1'], isAllowed: (a) => a === '127.0.0.1', ca, ...extra });
const url = (path, host = 'feed.test') => `https://${host}:${port}${path}`;

test('fetches over TLS from the checked address, verifying the certificate for the host name', async () => {
  routes.set('/feed', (req, res) => res.writeHead(200, { 'content-type': 'application/json', etag: '"v1"' }).end('{"ok":true}'));
  const result = await fetchFeed(url('/feed'), local());
  assert.equal(result.status, 200);
  assert.equal(Buffer.from(result.bytes).toString(), '{"ok":true}');
  // Without the test CA, the certificate is not trusted.
  await assert.rejects(fetchFeed(url('/feed'), { ...local(), ca: undefined }), FetchError);
});

test('conditional requests: 304 when the ETag matches', async () => {
  routes.set('/etag', (req, res) => (req.headers['if-none-match'] === '"v1"' ? res.writeHead(304).end() : res.writeHead(200).end('{}')));
  assert.equal((await fetchFeed(url('/etag'), local({ etag: '"v1"' }))).status, 304);
  assert.equal((await fetchFeed(url('/etag'), local())).status, 200);
});

test('gzip is decoded, and the limit applies to the decoded size', async () => {
  routes.set('/gzip', (req, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('{"a":1}')));
  routes.set('/bomb', (req, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(2_000_000, 0x20))));
  assert.equal(Buffer.from((await fetchFeed(url('/gzip'), local())).bytes).toString(), '{"a":1}');
  await assert.rejects(fetchFeed(url('/bomb'), local()), refusedBy('size-limit'));
});

test('redirects: at most 3, https only, each target checked, and the asked-for URL is kept', async () => {
  const hop = (to) => (req, res) => res.writeHead(301, { location: to }).end();
  routes.set('/r1', hop('/r2'));
  routes.set('/r2', hop(url('/feed', 'other.test')));
  const result = await fetchFeed(url('/r1'), local());
  assert.equal(result.url, url('/r1'));
  assert.equal(result.finalUrl, url('/feed', 'other.test'));

  routes.set('/loop', hop('/loop'));
  await assert.rejects(fetchFeed(url('/loop'), local()), refusedBy('ssrf'));
  routes.set('/to-http', hop(`http://feed.test:${port}/feed`));
  await assert.rejects(fetchFeed(url('/to-http'), local()), refusedBy('ssrf'));

  // other.test resolves to an address that is not allowed: the redirect to it is refused.
  routes.set('/to-other', hop(url('/feed', 'other.test')));
  const resolve = async (host) => (host === 'other.test' ? ['10.1.2.3'] : ['127.0.0.1']);
  await assert.rejects(fetchFeed(url('/to-other'), local({ resolve })), refusedBy('ssrf'));
});

test('a server that does not answer in time', async () => {
  routes.set('/slow', () => {});
  const started = Date.now();
  await assert.rejects(fetchFeed(url('/slow'), local({ timeoutMs: 300 })), FetchError);
  assert.ok(Date.now() - started < 3000);
});

test('the time limit covers a compressed body that stops, and a slow DNS answer', async () => {
  // Part of a gzip body, then nothing more: the connection stays open.
  const body = gzipSync(randomBytes(20_000));
  routes.set('/gzip-stall', (req, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).write(body.subarray(0, 2000)));
  let started = Date.now();
  await assert.rejects(fetchFeed(url('/gzip-stall'), local({ timeoutMs: 300 })), FetchError);
  assert.ok(Date.now() - started < 3000);

  const slow = () => new Promise((resolve) => setTimeout(() => resolve(['127.0.0.1']), 5000).unref());
  started = Date.now();
  await assert.rejects(fetchFeed(url('/feed'), local({ timeoutMs: 300, resolve: slow })), FetchError);
  assert.ok(Date.now() - started < 3000);
});

test('a compressed body cut short is an error, not a shorter feed', async () => {
  const body = gzipSync(randomBytes(20_000));
  routes.set('/gzip-cut', (req, res) => {
    res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': body.length }).write(body.subarray(0, 2000));
    setTimeout(() => res.socket.destroy(), 20);
  });
  await assert.rejects(fetchFeed(url('/gzip-cut'), local()), (e) => e instanceof FetchError && /Reading the feed failed/.test(e.message));
});

test('errors are FetchErrors', async () => {
  await assert.rejects(fetchFeed(url('/missing'), local()), (e) => e instanceof FetchError && /404/.test(e.message));
  await assert.rejects(fetchFeed('https://feed.test/', { resolve: async () => [] }), FetchError);
  await assert.rejects(fetchFeed('https://feed.test/', { resolve: async () => { throw new Error('ENOTFOUND'); } }), FetchError);
  routes.set('/bad-location', (req, res) => res.writeHead(302, { location: 'https://[oops/' }).end());
  await assert.rejects(fetchFeed(url('/bad-location'), local()), (e) => e instanceof FetchError && /Not a URL/.test(e.message));
});

test('feedLinks reads Link headers and <link> elements whose rel includes iqamah', () => {
  const html = `<!doctype html><html><head>
    <link rel="stylesheet" href="/a.css">
    <!-- <link rel="iqamah" href="https://commented.example/feed.json"> -->
    <LINK REL='alternate IQAMAH' HREF='https://vendor.example/feeds/1.json?a=1&amp;b=2'>
    <link href=https://vendor.example/feeds/1.json?a=1&b=2 rel=iqamah>
    </head><body><link rel="iqamah" href="https://body.example/ignored.json"></body></html>`;
  assert.deepEqual(feedLinks(html), ['https://vendor.example/feeds/1.json?a=1&b=2']);
  assert.deepEqual(feedLinks('', '<https://a.example/f.json>; rel="iqamah", <https://b.example/>; rel=preload'), ['https://a.example/f.json']);
  assert.deepEqual(feedLinks('', ['<https://a.example/f.json>; rel="next iqamah"', '<https://c.example/f.json>; rel=iqamah']),
    ['https://a.example/f.json', 'https://c.example/f.json']);
  assert.deepEqual(feedLinks('<link rel="iqamahs" href="x"><link rel="iqamah">'), []);
  // A comment that is never closed hides the rest of the page, as in a browser.
  assert.deepEqual(feedLinks('<head><!-- <link rel="iqamah" href="https://a.example/f.json">'), []);
});

test('feedLinks reads the head as a browser does: nothing from scripts, text or the body', () => {
  const evil = '<link rel="iqamah" href="https://evil.example/f.json">';
  const real = '<link rel="iqamah" href="https://real.example/f.json">';
  const none = [
    `<html><head><title>x</title><div class="comments">${evil}</div>`, // no </head>: the body starts at <div>
    `<head><script type="application/ld+json">{"name":"${evil}"}</script></head>`,
    `<head><script><!-- <script> </script> ${evil} --></script></head>`, // "</script>" inside "<!--<script>" is text
    `<head><style>/* ${evil} */</style><title>${evil}</title><noscript>${evil}</noscript></head>`,
    `<head><meta name="description" content='>${evil}'></head>`.replace(evil, evil.replaceAll('"', '&quot;')),
    `<head>Welcome ${evil}</head>`, // text ends the head
    `<head><template>${evil}</template></head>`,
    `<head></head><body>${evil}</body>`,
    `<head><!-- ${evil} --!> <!--> <!---></head><body>${evil}`,
    `<head><linK rel="iqamah" href="https://evil.example/f.json"></head>`, // a Kelvin sign is not a "k"
    `<head><link rel="iqamah x" href="https://evil.example/f.json"></head>`, // nor a no-break space a space
    `<head><link rel="iqamah" data-x="${'x'}" href`, // the page ends inside the tag
  ];
  for (const html of none) assert.deepEqual(feedLinks(html), [], html);
  const one = [
    `<!doctype html><title>x</title>${real}<p>Hello`, // no <html>, <head> or <body> tags at all
    `﻿<html><head><meta content="a > b">${real}</head>`,
    `<head><script>if (a < b) document.write("<link>")</script>${real}</head>`,
    `<head><script><!-- old browsers \n//--></script>${real}</head>`,
    `<head><title>a</TITLE >${real}</head>`,
    `<head></head>${real}<body>`, // the parser moves it into the head
    `<head><link data-note="a>b" rel="x iqamah\ty" href=" https://real.example/f.json\n"><link rel=IQAMAH href=https://real.example/f.json /></head>`,
  ];
  for (const html of one) assert.deepEqual(feedLinks(html), ['https://real.example/f.json'], html);
  // Character references: numbers and the five names; none of them can fail.
  assert.deepEqual(feedLinks('<link rel=iqamah href="https://a.example/?a=1&amp;b=&#50;&#x33;&apos;&#0;&#xD800;&#99999999;&apoſ;">'),
    ['https://a.example/?a=1&b=23\'���&apoſ;']);
});

test('feedLinks reads Link headers as RFC 8288 writes them', () => {
  const f = 'https://a.example/f.json';
  assert.deepEqual(feedLinks('', `<${f}>; title="a, b; c"; rel="iqamah"`), [f]);
  assert.deepEqual(feedLinks('', `</style.css>; rel=preload; as=style , <${f}> ;REL = "alternate IQAMAH"`), [f]);
  // "<...>" inside a quoted value is not a link.
  assert.deepEqual(feedLinks('', `</a.css>; rel=preload; title="x, <https://evil.example/f.json>; rel=iqamah"`), []);
  assert.deepEqual(feedLinks('', `</a.css>; title="say \\"hi\\", <https://evil.example/f.json>; rel=iqamah"; rel=x`), []);
  // Only the first rel of a link counts.
  assert.deepEqual(feedLinks('', `<${f}>; rel=preload; rel=iqamah`), []);
  assert.deepEqual(feedLinks('', `<${f}>; rel="iqamah`), []);
});

test('feedLinks takes linear time', () => {
  const link = '<link rel="iqamah" href="https://a.example/f.json">';
  for (const [html, header] of [['<!--'.repeat(100_000) + link, ''], ['<link'.repeat(100_000), ''],
    ['<link ' + 'a=b '.repeat(100_000), ''], ['', '<'.repeat(200_000)], ['', '<a>' + '; x'.repeat(100_000)],
    ['<script>' + '<!--<script>'.repeat(100_000), ''], ['<title>' + '</titl'.repeat(100_000), ''],
    ['<link a="' + '" a="'.repeat(100_000), ''], ['', '<a>; x="' + '\\"'.repeat(100_000)]]) {
    const started = performance.now();
    feedLinks(html, header);
    assert.ok(performance.now() - started < 1000, `${html.slice(0, 20)} ${header.slice(0, 20)}`);
  }
});

test('findFeed: the well-known URL first, then the one link on the home page', async () => {
  const feed = (req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"openiqamah":"0.2"}');
  const home = (links, header) => (req, res) =>
    res.writeHead(200, { 'content-type': 'text/html', ...(header ? { link: header } : {}) })
      .end(`<html><head>${links.map((l) => `<link rel="iqamah" href="${l}">`).join('')}</head></html>`);

  routes.set('/.well-known/iqamah.json', feed);
  routes.set('/', home([url('/elsewhere.json')]));
  let found = await findFeed(`https://feed.test:${port}`, local());
  assert.deepEqual([found.via, found.url], ['well-known', url('/.well-known/iqamah.json')]);

  // An HTML page at the well-known path is not a feed.
  routes.set('/.well-known/iqamah.json', (req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>'));
  routes.set('/elsewhere.json', feed);
  found = await findFeed(`https://feed.test:${port}/some/page`, local());
  assert.deepEqual([found.via, found.url], ['home-link', url('/elsewhere.json')]);

  routes.delete('/.well-known/iqamah.json');
  routes.set('/', home([], `<${url('/elsewhere.json', 'other.test')}>; rel="iqamah"`));
  found = await findFeed(`https://feed.test:${port}`, local());
  assert.deepEqual([found.via, found.url], ['home-link', url('/elsewhere.json', 'other.test')]);

  routes.set('/', home([url('/a.json'), url('/b.json')]));
  await assert.rejects(findFeed(`https://feed.test:${port}`, local()), /links to 2 feeds/);
  routes.set('/', home(['/relative.json']));
  await assert.rejects(findFeed(`https://feed.test:${port}`, local()), /not an absolute https/);
  routes.set('/', home([]));
  await assert.rejects(findFeed(`https://feed.test:${port}`, local()), /no rel="iqamah" link/);
  await assert.rejects(findFeed('http://feed.test/', local()), refusedBy('ssrf'));
});


test('a response that is not the feed is not read: its connection is closed', async () => {
  // A 404 whose body never ends.
  let closed;
  const gone = new Promise((resolve) => (closed = resolve));
  routes.set('/endless', (req, res) => {
    res.writeHead(404, { 'content-type': 'text/html' });
    const timer = setInterval(() => res.write('x'.repeat(65536)), 5);
    res.on('close', () => { clearInterval(timer); closed(); });
  });
  await assert.rejects(fetchFeed(url('/endless'), local()), (e) => e instanceof FetchError && e.status === 404);
  await Promise.race([gone, new Promise((_, fail) => setTimeout(() => fail(new Error('the connection stayed open')), 2000).unref())]);
});

test('a 304 that was not asked for is an error', async () => {
  routes.set('/always-304', (req, res) => res.writeHead(304).end());
  await assert.rejects(fetchFeed(url('/always-304'), local()), /304/);
  assert.equal((await fetchFeed(url('/always-304'), local({ lastModified: 'Mon, 07 Dec 2026 15:00:00 GMT' }))).status, 304);
});

test('an address that refuses the connection is skipped for the next one', async () => {
  // Nothing listens on 127.0.0.2: the server is on 127.0.0.1 only.
  routes.set('/feed', (req, res) => res.writeHead(200).end('{"ok":true}'));
  const both = local({ resolve: async () => ['127.0.0.2', '127.0.0.1'], isAllowed: () => true });
  assert.equal((await fetchFeed(url('/feed'), both)).status, 200);
  await assert.rejects(fetchFeed(url('/feed'), local({ resolve: async () => ['127.0.0.2'], isAllowed: () => true })), FetchError);
});

test('findFeed: a well-known URL that fails is a failed fetch, not a reason to follow the home page link', async () => {
  const seen = [];
  const feed = (req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"openiqamah":"0.2"}');
  routes.set('/elsewhere.json', feed);
  routes.set('/', (req, res) => {
    seen.push(req.headers['if-none-match'] ?? null);
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<link rel="iqamah" href="${url('/elsewhere.json')}">`);
  });
  const site = `https://feed.test:${port}`;
  for (const status of [500, 503, 429, 408]) {
    routes.set('/.well-known/iqamah.json', (req, res) => res.writeHead(status).end());
    await assert.rejects(findFeed(site, local()), (e) => e instanceof FetchError && !(e instanceof NoFeedError) && e.status === status);
  }
  routes.set('/.well-known/iqamah.json', (req, res) => res.writeHead(302, { location: `http://feed.test:${port}/feed` }).end());
  await assert.rejects(findFeed(site, local()), refusedBy('ssrf'));
  routes.set('/.well-known/iqamah.json', () => {});
  await assert.rejects(findFeed(site, local({ timeoutMs: 200 })), refusedBy('ssrf'));
  assert.deepEqual(seen, [], 'the home page was not asked');

  // Answers that say "there is nothing here" lead to the home page.
  for (const status of [404, 410, 403]) {
    routes.set('/.well-known/iqamah.json', (req, res) => res.writeHead(status).end());
    assert.equal((await findFeed(site, local({ etag: '"v1"' }))).via, 'home-link');
  }
  // So does a page, even one larger than a feed may be. A feed that large is still the feed, and is refused.
  routes.set('/.well-known/iqamah.json', (req, res) => res.writeHead(200).end(`<html>${' '.repeat(1_100_000)}</html>`));
  assert.equal((await findFeed(site, local())).via, 'home-link');
  routes.set('/.well-known/iqamah.json', (req, res) => res.writeHead(200).end(`{"x-pad":"${' '.repeat(1_100_000)}"}`));
  await assert.rejects(findFeed(site, local()), refusedBy('size-limit'));
  // The ETag is the feed's: the home page is never asked whether it matches.
  assert.deepEqual(seen, [null, null, null, null]);
});

test('findFeed: NoFeedError when the website has no feed, another FetchError when a fetch failed', async () => {
  const site = `https://feed.test:${port}`;
  routes.delete('/.well-known/iqamah.json');
  routes.set('/', (req, res) => res.writeHead(200).end('<html><head></head></html>'));
  await assert.rejects(findFeed(site, local()), NoFeedError);
  routes.delete('/');
  await assert.rejects(findFeed(site, local()), NoFeedError);
  routes.set('/', (req, res) => res.writeHead(503).end());
  await assert.rejects(findFeed(site, local()), (e) => e instanceof FetchError && !(e instanceof NoFeedError) && e.status === 503);
  // A link that is not followed: the feed it points to failed, which is not "no feed".
  routes.set('/', (req, res) => res.writeHead(200).end(`<link rel="iqamah" href="${url('/down.json')}">`));
  routes.set('/down.json', (req, res) => res.writeHead(500).end());
  await assert.rejects(findFeed(site, local()), (e) => e instanceof FetchError && !(e instanceof NoFeedError) && e.status === 500);
});
