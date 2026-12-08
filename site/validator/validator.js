// The feed validator page. The feed is checked here, in the browser, with the reference implementation.

import { checkFeed, DRAFTS, MAX_BYTES } from '/lib/openiqamah/index.js';
import { renderReport } from '/assets/report.js';

const $ = (id) => document.getElementById(id);
const status = $('status');
/** What will be checked: the bytes of a fetched or uploaded file, or pasted text. */
let source;

function say(message, isError = false) {
  status.textContent = message;
  status.className = isError ? 'error' : '';
}

function asOf() {
  const text = $('now').value.trim();
  if (!text) return new Date();
  const now = new Date(text);
  if (Number.isNaN(now.getTime())) throw new Error(`"${text}" is not a time. Write it like 2026-12-07T12:00:00Z.`);
  return now;
}

function check() {
  if (!source) return say('Fetch, upload or paste a feed first.', true);
  try {
    const now = asOf();
    const input = source.bytes ?? source.text;
    // The draft of the next version is read too, so that it can be tried out; the report says it isn't released.
    renderReport($('report'), checkFeed(input, { now, draft: true }), input, now, source.http, Object.keys(DRAFTS));
    say(`Checked ${source.label}.`);
  } catch (e) {
    $('report').replaceChildren();
    say(e.message, true);
  }
}

/** Shows the bytes in the text box, without making them the source: checking uses the bytes as they are. */
function load(bytes, label, http) {
  source = { bytes, label, http };
  $('feed').value = new TextDecoder().decode(bytes);
  check();
}

$('feed').addEventListener('input', () => {
  source = { text: $('feed').value, label: 'the pasted feed' };
});

$('file').addEventListener('change', async () => {
  const file = $('file').files?.[0];
  if (!file) return;
  // A larger file is rejected anyway (rule size-limit): there is no need to read all of it.
  const bytes = new Uint8Array(await file.slice(0, MAX_BYTES + 1).arrayBuffer());
  load(bytes, file.name);
});

async function readLimited(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      break;
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** What the response headers a browser may read say about SPEC §2.3. ETag is hidden from scripts by CORS. */
function httpProblems(response) {
  const problems = [];
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') {
    problems.push({ rule: 'media-type', path: '', message: `Served as ${type || 'no Content-Type'}; it must be application/json.` });
  }
  const maxAge = /(?:^|,)\s*max-age=(\d+)/i.exec(response.headers.get('cache-control') ?? '')?.[1];
  if (maxAge === undefined || Number(maxAge) < 300 || Number(maxAge) > 86400) {
    problems.push({ rule: 'caching', path: '', message: `Cache-Control should have a max-age from 300 to 86400 seconds; it has ${maxAge ?? 'none'}.` });
  }
  return problems;
}

async function fetchFeed() {
  const text = $('url').value.trim();
  let url;
  try {
    url = new URL(text);
  } catch {
    return say('Enter the full URL, starting with https://.', true);
  }
  if (url.protocol !== 'https:') return say('Feeds are served over HTTPS (rule https): enter an https:// URL.', true);
  $('fetch').disabled = true;
  say(`Fetching ${url.href}…`);
  try {
    const response = await fetch(url, {
      mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return say(`${url.href} answered ${response.status} ${response.statusText}.`, true);
    // Apps keep fetching the URL they were given, not where it redirects (rule poll-given-url).
    const label = response.redirected ? `${url.href}, redirected to ${response.url}` : url.href;
    load(await readLimited(response), label, httpProblems(response));
  } catch (e) {
    say(e.name === 'TimeoutError'
      ? `${url.href} did not answer within 10 seconds.`
      : `Your browser could not read ${url.href}. Usually the feed doesn't send Access-Control-Allow-Origin: * (rule cors), which browsers need; or the address is wrong. Open the URL, save the file, and upload it here.`, true);
  } finally {
    $('fetch').disabled = false;
  }
}

$('fetch').addEventListener('click', fetchFeed);
$('url').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') fetchFeed();
});
$('check').addEventListener('click', check);

// A link can fill in the URL (?url=…), but only a click fetches it.
const given = new URL(location.href).searchParams.get('url');
if (given?.startsWith('https://')) $('url').value = given;
