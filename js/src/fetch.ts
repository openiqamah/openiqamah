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
    /** The HTTP status of the final response, when it was not 200 (or 304). */
    readonly status?: number,
  ) {
    super(message);
    this.name = 'FetchError';
  }
}

/**
 * From `findFeed`: the website answered, and it has no feed (SPEC §4.1). Any other FetchError is a fetch that failed,
 * which says nothing about whether there is a feed.
 */
export class NoFeedError extends FetchError {
  constructor(message: string) {
    super(message);
    this.name = 'NoFeedError';
  }
}

// How a body that was too large started, to tell a feed from a page (findFeed).
const bodyStart = new WeakMap<FetchError, Uint8Array>();
// Errors from an address that could not be connected to at all: the host's next address is tried.
const unreachable = new WeakSet<FetchError>();
const UNREACHABLE = ['ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL'];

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
      // Every address was checked. One that can't be connected to at all, as IPv6 on a network without it, is skipped.
      let response: Response | undefined;
      for (const [k, address] of addresses.entries()) {
        try {
          response = await get(url, address, options, deadline.signal, maxBytes);
          break;
        } catch (e) {
          if (!(e instanceof FetchError) || !unreachable.has(e) || k === addresses.length - 1) throw e;
        }
      }
      if (!response) throw new FetchError(`${host} has no address.`);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirects >= (options.maxRedirects ?? 3)) throw new FetchError('Too many redirects.', 'ssrf');
        const location = response.headers.location;
        if (!location) throw new FetchError(`A ${response.status} redirect without a Location.`);
        url = checkUrl(location, url);
        continue;
      }
      if (response.status === 304 && !options.etag && !options.lastModified) {
        throw new FetchError(`${url.href} answered 304 to a request that did not ask whether the feed had changed.`);
      }
      if (response.status !== 200 && response.status !== 304) {
        throw new FetchError(`${url.href} answered ${response.status}.`, undefined, response.status);
      }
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

const SPACE = '\t\n\f\r ';
const lower = (text: string) => text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
const trim = (text: string) => text.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
const hasIqamah = (rel: string) => lower(rel).split(/[\t\n\f\r ]+/).includes('iqamah');

/**
 * A home page's feed links (SPEC §4.1, rule home-link-parse): the targets of `Link` headers and of `<link>` elements
 * in the page's head whose rel includes `iqamah`, each once. HTML is read as a browser's parser builds it: a `<link>`
 * in the body, or in the text of a script, a style or a comment, is not a link.
 */
export function feedLinks(html: string, linkHeader?: string | string[]): string[] {
  const found: string[] = [];
  const header = Array.isArray(linkHeader) ? linkHeader.join(', ') : linkHeader ?? '';
  for (const [target, rel] of headerLinks(header)) if (rel !== undefined && hasIqamah(rel)) found.push(target);
  for (const attributes of headLinks(html)) {
    const href = attributes.get('href');
    if (href !== undefined && hasIqamah(attributes.get('rel') ?? '')) found.push(href);
  }
  return [...new Set(found.map(trim))];
}

/** The links of a `Link` header (RFC 8288), each with its first `rel`. Stops at the first thing that is not a link. */
function headerLinks(header: string): [target: string, rel: string | undefined][] {
  const links: [string, string | undefined][] = [];
  const n = header.length;
  let i = 0;
  const space = () => {
    while (header[i] === ' ' || header[i] === '\t') i++;
  };
  for (;;) {
    space();
    while (header[i] === ',') {
      i++;
      space();
    }
    if (header[i] !== '<') return links;
    const close = header.indexOf('>', i + 1);
    if (close < 0) return links;
    const target = header.slice(i + 1, close);
    i = close + 1;
    let rel: string | undefined;
    for (space(); header[i] === ';'; space()) {
      i++;
      space();
      let start = i;
      while (i < n && !';,= \t'.includes(header[i] as string)) i++;
      const name = lower(header.slice(start, i));
      space();
      let value = '';
      if (header[i] === '=') {
        i++;
        space();
        if (header[i] === '"') {
          // A quoted value can hold commas and semicolons, and "<...>" that is not a link.
          for (i++; i < n && header[i] !== '"'; i++) {
            if (header[i] === '\\' && i + 1 < n) i++;
            value += header[i];
          }
          if (i >= n) return links;
          i++;
        } else {
          start = i;
          while (i < n && !';, \t'.includes(header[i] as string)) i++;
          value = header.slice(start, i);
        }
      }
      if (name === 'rel' && rel === undefined) rel = value;
    }
    links.push([target, rel]);
    if (i < n && header[i] !== ',') return links;
  }
}

// Elements that can be in <head>. The first tag of any other element, or text, starts the body.
const HEAD_VOID = ['html', 'head', 'base', 'basefont', 'bgsound', 'link', 'meta'];
// Their contents are text, not elements: read up to their end tag.
const HEAD_TEXT = ['title', 'style', 'noscript', 'noframes'];

/** The attributes of each `<link>` element in the head of a page, as the HTML parser of a browser finds them. */
function headLinks(html: string): Map<string, string>[] {
  const links: Map<string, string>[] = [];
  const n = html.length;
  let i = html.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < n) {
    const c = html[i] as string;
    if (c !== '<') {
      if (!SPACE.includes(c)) break; // text: the body has started
      i++;
    } else if (html.startsWith('<!--', i)) {
      if (html[i + 4] === '>') i += 5;
      else if (html.startsWith('->', i + 4)) i += 6;
      else {
        const end = /--!?>/g;
        end.lastIndex = i + 4;
        if (!end.test(html)) break; // a comment that is never closed runs to the end
        i = end.lastIndex;
      }
    } else if (html[i + 1] === '!' || html[i + 1] === '?' || (html[i + 1] === '/' && !/[A-Za-z]/.test(html[i + 2] ?? ''))) {
      // A doctype, or what the parser treats as a comment: up to the next ">".
      const end = html.indexOf('>', i + 2);
      if (end < 0) break;
      i = end + 1;
    } else if (!/[A-Za-z]/.test(html[i + 1] === '/' ? html[i + 2] ?? '' : html[i + 1] ?? '')) {
      break; // "<" that starts no tag is text
    } else {
      const closing = html[i + 1] === '/';
      const tag = readTag(html, i + (closing ? 2 : 1));
      if (!tag) break; // the page ends inside a tag
      i = tag.end;
      if (closing) {
        if (['body', 'html', 'br'].includes(tag.name)) break;
      } else if (tag.name === 'link') {
        links.push(tag.attributes);
      } else if (tag.name === 'script') {
        i = scriptEnd(html, i);
      } else if (HEAD_TEXT.includes(tag.name)) {
        const end = new RegExp(`</${tag.name}[\\t\\n\\f\\r />]`, 'gi');
        end.lastIndex = i;
        const m = end.exec(html);
        if (!m) break;
        i = m.index; // its end tag is read next, and ignored
      } else if (!HEAD_VOID.includes(tag.name)) {
        break; // <body>, <div>, <template> and so on: not in the head, or not read here
      }
    }
  }
  return links;
}

/** Reads a tag from its name, at `i`, to after its ">". Undefined when the text ends first. */
function readTag(html: string, i: number): { name: string; attributes: Map<string, string>; end: number } | undefined {
  const n = html.length;
  let start = i;
  while (i < n && !'\t\n\f\r />'.includes(html[i] as string)) i++;
  const name = lower(html.slice(start, i));
  const attributes = new Map<string, string>();
  for (;;) {
    while (i < n && '\t\n\f\r /'.includes(html[i] as string)) i++;
    if (i >= n) return undefined;
    if (html[i] === '>') return { name, attributes, end: i + 1 };
    start = i++;
    while (i < n && !'\t\n\f\r />='.includes(html[i] as string)) i++;
    const attribute = lower(html.slice(start, i));
    while (i < n && SPACE.includes(html[i] as string)) i++;
    let value = '';
    if (html[i] === '=') {
      i++;
      while (i < n && SPACE.includes(html[i] as string)) i++;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        if (close < 0) return undefined;
        value = html.slice(i + 1, close);
        i = close + 1;
      } else {
        start = i;
        while (i < n && !'\t\n\f\r >'.includes(html[i] as string)) i++;
        value = html.slice(start, i);
      }
    }
    if (!attributes.has(attribute)) attributes.set(attribute, decodeEntities(value));
  }
}

/**
 * Where a script that starts at `i` ends: before its end tag, or at the end of the page. Inside "<!--" a script can
 * hold "<script>" and "</script>" as text, as the HTML standard's script data states say.
 */
function scriptEnd(html: string, i: number): number {
  const token = /<!--|-->|<\/?script[\t\n\f\r />]/gi;
  token.lastIndex = i;
  let state: 'data' | 'escaped' | 'double' = 'data';
  for (let m = token.exec(html); m; m = token.exec(html)) {
    const text = m[0].toLowerCase();
    if (text === '<!--') state = state === 'data' ? 'escaped' : state;
    else if (text === '-->') state = 'data';
    else if (text.startsWith('</')) {
      if (state !== 'double') return m.index;
      state = 'escaped';
    } else if (state === 'escaped') state = 'double';
  }
  return html.length;
}

/** Whether a body starts like a JSON object: `{`, after any whitespace or byte order mark. */
function isJsonObject(bytes: Uint8Array): boolean {
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d) i++;
  return bytes[i] === 0x7b;
}

function decodeEntities(text: string): string {
  return text.replace(/&(?:#([0-9]{1,8})|#[xX]([0-9a-fA-F]{1,8})|(amp|quot|apos|lt|gt));/g, (_whole, dec, hex, name) => {
    if (name) return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' } as Record<string, string>)[name as string] as string;
    const code = parseInt(dec ?? hex, dec ? 10 : 16);
    // As in HTML: no character for 0, a surrogate or a number past the last code point.
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '�';
  });
}

/** Whether the answer means that there is nothing at the URL, rather than that the fetch failed (SPEC §4.1). */
const notThere = (e: FetchError) =>
  e.rule === 'size-limit'
    ? !isJsonObject(bodyStart.get(e) ?? new Uint8Array())
    : e.status !== undefined && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

/**
 * Finds the feed of a masjid's website as SPEC §4.1 says: its well-known URL, or else the one feed its home page links
 * to. The feed found this way speaks for that website (§4.4).
 *
 * Throws NoFeedError when the website has no feed. Throws another FetchError when a fetch failed: the well-known URL
 * answered with a server error or not at all, for example. That says nothing about the feed, and the home page is
 * not read then (rule find-failed). `etag` and `lastModified` are sent with requests for the feed only.
 */
export async function findFeed(website: string, options: FetchOptions = {}): Promise<FoundFeed> {
  const origin = checkUrl(website).origin;
  const wellKnown = `${origin}/.well-known/iqamah.json`;
  try {
    const found = await fetchFeed(wellKnown, options);
    // Some hosts answer every path with an HTML page: that is not a feed, so look for a home page link instead.
    if (found.status === 304 || isJsonObject(found.bytes)) return { ...found, via: 'well-known' };
  } catch (e) {
    // A feed that is there but too large is still the feed, and is rejected (rule size-limit).
    if (!(e instanceof FetchError) || !notThere(e)) throw e;
  }
  let home: FetchResult;
  try {
    // A home page may be larger than a feed; only its <head> matters. It is not the feed: no etag is sent for it.
    const { etag: _etag, lastModified: _lastModified, ...plain } = options;
    home = await fetchFeed(`${origin}/`, { ...plain, accept: 'text/html', maxBytes: 4 * (options.maxBytes ?? MAX_BYTES) });
  } catch (e) {
    const message = `No feed at ${wellKnown}, and the home page could not be read: ${(e as Error).message}`;
    if (!(e instanceof FetchError)) throw e;
    throw e.rule !== 'size-limit' && notThere(e) ? new NoFeedError(message) : new FetchError(message, e.rule, e.status);
  }
  const links = feedLinks(new TextDecoder().decode(home.bytes), home.headers.link);
  if (!links.length) throw new NoFeedError(`No feed at ${wellKnown}, and the home page has no rel="iqamah" link.`);
  if (links.length > 1) throw new NoFeedError(`The home page links to ${links.length} feeds, so all are ignored (rule home-link).`);
  const target = links[0] as string;
  if (!/^https:\/\//i.test(target)) throw new NoFeedError(`The home page links to ${target}, which is not an absolute https:// URL (rule home-link).`);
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
          // The body is not needed. Left to arrive, it would keep the connection open with no limit on its size.
          res.on('error', () => {});
          res.destroy();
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
            const tooLarge = new FetchError(`The feed is larger than ${maxBytes} bytes.`, 'size-limit');
            bodyStart.set(tooLarge, new Uint8Array(chunks[0] ?? chunk).slice(0, 64));
            reject(tooLarge);
            return;
          }
          chunks.push(chunk);
        });
        body.on('end', () => resolve({ status, headers: res.headers, bytes: new Uint8Array(Buffer.concat(chunks)) }));
        body.on('error', (e: Error) => reject(new FetchError(`Reading the feed failed: ${e.message}`)));
      },
    );
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (signal.aborted) return reject(e);
      const failed = new FetchError(`Fetching ${url.href} failed: ${e.message}`);
      if (UNREACHABLE.includes(e.code ?? '')) unreachable.add(failed);
      reject(failed);
    });
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    req.end();
  });
}
