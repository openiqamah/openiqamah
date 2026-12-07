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
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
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

function checkUrl(text: string): URL {
  let url: URL;
  try {
    url = new URL(text);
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
      const addresses = isIP(host) ? [host] : await resolve(host);
      if (!addresses.length) throw new FetchError(`${host} has no address.`);
      const refused = addresses.find((a) => !isAllowed(a));
      if (refused !== undefined) throw new FetchError(`${host} resolves to ${refused}, which is not a public address.`, 'ssrf');
      const address = addresses[0] as string;
      const response = await get(url, address, options, deadline.signal, maxBytes);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirects >= (options.maxRedirects ?? 3)) throw new FetchError('Too many redirects.', 'ssrf');
        const location = response.headers.location;
        if (!location) throw new FetchError(`A ${response.status} redirect without a Location.`);
        url = checkUrl(new URL(location, url).href);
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

interface Response {
  status: number;
  headers: IncomingHttpHeaders;
  bytes: Uint8Array;
}

function get(url: URL, address: string, options: FetchOptions, signal: AbortSignal, maxBytes: number): Promise<Response> {
  const family = isIP(address);
  const headers: Record<string, string> = {
    accept: 'application/json',
    'accept-encoding': 'gzip, deflate, br',
    'user-agent': options.userAgent ?? 'openiqamah (+https://openiqamah.org)',
  };
  if (options.etag) headers['if-none-match'] = options.etag;
  if (options.lastModified) headers['if-modified-since'] = options.lastModified;
  return new Promise((resolve, reject) => {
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
        const body = decoder ? res.pipe(decoder) : res;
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
    req.end();
  });
}
