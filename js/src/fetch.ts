// Fetching a feed from a URL someone else chose, as SPEC §5.2 requires (rule ssrf). Node only.
//   - HTTPS only, without credentials in the URL.
//   - Every address the host resolves to must be public; the connection goes to the address that was checked, so
//     a second DNS answer can't point it elsewhere (DNS rebinding).
//   - Redirects are followed by hand, at most 3, each checked the same way.
//   - At most 1 MiB after decoding, and 10 seconds in all.

import { lookup as dnsLookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { MAX_BYTES } from './check.js';

export class FetchError extends Error {
  constructor(
    message: string,
    /** `ssrf` or `size-limit` when a rule refused the fetch. */
    readonly rule?: 'ssrf' | 'size-limit',
  ) {
    super(message);
    this.name = 'FetchError';
  }
}

export interface FetchOptions {
  /** Default 10,000. */
  timeoutMs?: number;
  /** Default 3. */
  maxRedirects?: number;
  /** Default 1 MiB, after decoding. */
  maxBytes?: number;
  /** Sent as If-None-Match, from an earlier response. */
  etag?: string;
  /** Sent as If-Modified-Since, from an earlier response. */
  lastModified?: string;
  userAgent?: string;
  /** Default `application/json`. */
  accept?: string;
  /** For tests: resolves a host name to its addresses. */
  resolve?: (host: string) => Promise<string[]>;
  /** For tests: decides whether an address may be connected to. */
  isAllowed?: (address: string) => boolean;
  /** For tests: extra trusted certificate authorities. */
  ca?: string | Buffer;
}

export interface FetchResult {
  /** The URL that was asked for. Keep fetching this one: never store a redirect's target (rule poll-given-url). */
  url: string;
  /** The URL that answered, after redirects. */
  finalUrl: string;
  /** 200, or 304 when the feed has not changed since `etag` or `lastModified`. */
  status: 200 | 304;
  headers: IncomingHttpHeaders;
  /** The decoded body; empty for 304. */
  bytes: Uint8Array;
}

// Addresses a feed may not be fetched from: everything that isn't the public internet.
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 128], ['::1', 128], ['::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32],
  ['3fff::', 20], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(network, prefix, 'ipv6');

function expandIpv6(address: string): number[] {
  let text = address.toLowerCase().split('%')[0] ?? '';
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4?.[1]) {
    const [a = 0, b = 0, c = 0, d = 0] = v4[1].split('.').map(Number);
    text = text.slice(0, -v4[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.map((g) => parseInt(g, 16));
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/** Whether an IP address is on the public internet. IPv6 addresses that carry an IPv4 one are judged by it. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family !== 6) return false;
  const g = expandIpv6(address);
  if (g.length !== 8 || g.some((n) => Number.isNaN(n))) return false;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  // IPv4-mapped (::ffff:a.b.c.d) and NAT64 (64:ff9b::a.b.c.d): the IPv4 address is the one reached.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) return isPublicAddress(v4From(g6, g7));
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return isPublicAddress(v4From(g6, g7));
  // 6to4 (2002:a.b.c.d::) carries an IPv4 address in its second and third groups.
  if (g0 === 0x2002) return isPublicAddress(v4From(g1, g2)) && !blocked.check(address, 'ipv6');
  // Global unicast is 2000::/3; anything else is not on the public internet.
  return (g0 & 0xe000) === 0x2000 && !blocked.check(address, 'ipv6');
}

async function systemResolve(host: string): Promise<string[]> {
  return (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);
}

/** Resolves a host name within the deadline: a resolver that stalls can't hold the fetch past it. */
function resolveBefore(resolve: (host: string) => Promise<string[]>, host: string, signal: AbortSignal): Promise<string[]> {
  return new Promise((done, fail) => {
    const onAbort = () => fail(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    resolve(host).then(
      (addresses) => done(addresses),
      (e: Error) => fail(new FetchError(`${host} could not be resolved: ${e.message}`)),
    ).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Checks a URL, or a redirect's Location resolved against `base`. */
function checkUrl(text: string, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(text, base);
  } catch {
    throw new FetchError(`Not a URL: ${text}`);
  }
  if (url.protocol !== 'https:') throw new FetchError(`Only https:// URLs can be fetched, not ${url.protocol}`, 'ssrf');
  if (url.username || url.password) throw new FetchError('A URL with a user name or password is refused.', 'ssrf');
  return url;
}

/** Fetches a feed safely. Throws FetchError for anything but a 200 (or a 304 for a conditional request). */
export async function fetchFeed(urlText: string, options: FetchOptions = {}): Promise<FetchResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const resolve = options.resolve ?? systemResolve;
  const isAllowed = options.isAllowed ?? isPublicAddress;
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), timeoutMs);
  try {
    let url = checkUrl(urlText);
    for (let redirects = 0; ; redirects++) {
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const addresses = isIP(host) ? [host] : await resolveBefore(resolve, host, deadline.signal);
      if (!addresses.length) throw new FetchError(`${host} has no address.`);
      const refused = addresses.find((a) => !isAllowed(a));
      if (refused !== undefined) throw new FetchError(`${host} resolves to ${refused}, which is not a public address.`, 'ssrf');
      const address = addresses[0] as string;
      const response = await get(url, address, options, deadline.signal, maxBytes);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirects >= (options.maxRedirects ?? 3)) throw new FetchError('Too many redirects.', 'ssrf');
        const location = response.headers.location;
        if (!location) throw new FetchError(`A ${response.status} redirect without a Location.`);
        url = checkUrl(location, url);
        continue;
      }
      if (response.status !== 200 && response.status !== 304) throw new FetchError(`${url.href} answered ${response.status}.`);
      return { url: urlText, finalUrl: url.href, status: response.status, headers: response.headers, bytes: response.bytes };
    }
  } catch (e) {
    if (deadline.signal.aborted) throw new FetchError(`No complete answer within ${timeoutMs / 1000} seconds.`, 'ssrf');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export interface FoundFeed extends FetchResult {
  /** How the feed was found (SPEC §4.1). `url` is the URL to keep fetching: the well-known URL, or the link's target. */
  via: 'well-known' | 'home-link';
}

/** A home page's feed links (SPEC §2.2): `Link` headers and `<link>` elements whose rel includes `iqamah`. */
export function feedLinks(html: string, linkHeader?: string | string[]): string[] {
  const found: string[] = [];
  const header = Array.isArray(linkHeader) ? linkHeader.join(', ') : linkHeader ?? '';
  // Each pattern stops at the next "<", so that no input makes it scan the rest of the page from every start.
  for (const m of header.matchAll(/<([^<>]*)>((?:\s*;\s*[^;,]*)*)/g)) {
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,"]+))/i.exec(m[2] ?? '');
    if (rel && hasIqamah(rel[1] ?? rel[2] ?? '')) found.push(m[1] ?? '');
  }
  const head = withoutComments(html).split(/<\/head\s*>/i)[0] ?? '';
  for (const tag of head.matchAll(/<link\b([^<>]*)>/gi)) {
    const attributes = new Map<string, string>();
    for (const a of (tag[1] ?? '').matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g)) {
      const name = (a[1] ?? '').toLowerCase();
      if (!attributes.has(name)) attributes.set(name, decodeEntities(a[2] ?? a[3] ?? a[4] ?? ''));
    }
    if (hasIqamah(attributes.get('rel') ?? '') && attributes.has('href')) found.push(attributes.get('href') ?? '');
  }
  return [...new Set(found.map((u) => u.trim()))];
}

/** The text outside HTML comments. A comment that is never closed runs to the end, as in a browser. */
function withoutComments(html: string): string {
  let kept = '';
  let i = 0;
  for (let start = html.indexOf('<!--'); start >= 0; start = html.indexOf('<!--', i)) {
    kept += html.slice(i, start);
    const end = html.indexOf('-->', start + 4);
    if (end < 0) return kept;
    i = end + 3;
  }
  return kept + html.slice(i);
}

/** Whether a body starts like a JSON object: `{`, after any whitespace or byte order mark. */
function isJsonObject(bytes: Uint8Array): boolean {
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d) i++;
  return bytes[i] === 0x7b;
}

const hasIqamah = (rel: string) => rel.toLowerCase().split(/\s+/).includes('iqamah');

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|quot|apos|lt|gt));/gi, (whole, dec, hex, name) => {
    if (dec || hex) {
      const code = parseInt(dec ?? hex, dec ? 10 : 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' } as Record<string, string>)[String(name).toLowerCase()] ?? whole;
  });
}

/**
 * Finds the feed of a masjid's website as SPEC §4.1 says: its well-known URL, or else the one feed its home page links
 * to. The feed found this way speaks for that website (§4.4). Throws FetchError when there is none.
 */
export async function findFeed(website: string, options: FetchOptions = {}): Promise<FoundFeed> {
  const origin = checkUrl(website).origin;
  try {
    const found = await fetchFeed(`${origin}/.well-known/iqamah.json`, options);
    // Some hosts answer every path with an HTML page: that is not a feed, so look for a home page link instead.
    if (found.status === 304 || isJsonObject(found.bytes)) return { ...found, via: 'well-known' };
  } catch (e) {
    // A feed that is there but too large is still the feed, and is rejected (rule size-limit).
    if (!(e instanceof FetchError) || e.rule) throw e;
  }
  let home: FetchResult;
  try {
    // A home page may be larger than a feed; only its <head> matters.
    home = await fetchFeed(`${origin}/`, { ...options, accept: 'text/html', maxBytes: 4 * (options.maxBytes ?? MAX_BYTES) });
  } catch (e) {
    throw new FetchError(`No feed at ${origin}/.well-known/iqamah.json, and the home page could not be read: ${(e as Error).message}`);
  }
  const links = feedLinks(new TextDecoder().decode(home.bytes), home.headers.link);
  if (!links.length) throw new FetchError(`No feed at ${origin}/.well-known/iqamah.json, and the home page has no rel="iqamah" link.`);
  if (links.length > 1) throw new FetchError(`The home page links to ${links.length} feeds, so all are ignored (rule home-link).`);
  const target = links[0] as string;
  if (!/^https:\/\//i.test(target)) throw new FetchError(`The home page links to ${target}, which is not an absolute https:// URL (rule home-link).`);
  return { ...(await fetchFeed(target, options)), via: 'home-link' };
}

interface Response {
  status: number;
  headers: IncomingHttpHeaders;
  bytes: Uint8Array;
}

function get(url: URL, address: string, options: FetchOptions, signal: AbortSignal, maxBytes: number): Promise<Response> {
  const family = isIP(address);
  const headers: Record<string, string> = {
    accept: options.accept ?? 'application/json',
    'accept-encoding': 'gzip, deflate, br',
    'user-agent': options.userAgent ?? 'openiqamah (+https://openiqamah.org)',
  };
  if (options.etag) headers['if-none-match'] = options.etag;
  if (options.lastModified) headers['if-modified-since'] = options.lastModified;
  return new Promise((resolve, reject) => {
    // The deadline ends the request whatever stage it is at, reading a compressed body included.
    const onAbort = () => {
      req.destroy();
      reject(signal.reason);
    };
    const req = request(
      url,
      {
        method: 'GET',
        headers,
        signal,
        agent: false, // a new connection for every request: none is reused from an earlier fetch
        ...(options.ca ? { ca: options.ca } : {}),
        // Connect to the checked address; TLS still verifies the certificate for the URL's host name.
        lookup: (_host, opts, callback) => {
          if ((opts as { all?: boolean }).all) (callback as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address, family }]);
          else (callback as (e: null, a: string, f: number) => void)(null, address, family);
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status !== 200) {
          res.resume();
          resolve({ status, headers: res.headers, bytes: new Uint8Array() });
          return;
        }
        const encoding = String(res.headers['content-encoding'] ?? 'identity').toLowerCase();
        const decoder =
          encoding === 'gzip' || encoding === 'x-gzip' ? createGunzip()
          : encoding === 'deflate' ? createInflate()
          : encoding === 'br' ? createBrotliDecompress()
          : encoding === 'identity' ? undefined
          : null;
        if (decoder === null) {
          res.destroy();
          reject(new FetchError(`Unknown Content-Encoding: ${encoding}`));
          return;
        }
        // pipeline, unlike pipe, passes on a body that ends early or fails, rather than leaving the decoder waiting.
        const body = decoder ?? res;
        if (decoder) pipeline(res, decoder, (e) => e && reject(new FetchError(`Reading the feed failed: ${e.message}`)));
        const chunks: Buffer[] = [];
        let size = 0;
        body.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            decoder?.destroy();
            reject(new FetchError(`The feed is larger than ${maxBytes} bytes.`, 'size-limit'));
            return;
          }
          chunks.push(chunk);
        });
        body.on('end', () => resolve({ status, headers: res.headers, bytes: new Uint8Array(Buffer.concat(chunks)) }));
        body.on('error', (e: Error) => reject(new FetchError(`Reading the feed failed: ${e.message}`)));
      },
    );
    req.on('error', (e) => reject(signal.aborted ? e : new FetchError(`Fetching ${url.href} failed: ${e.message}`)));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    req.end();
  });
}
