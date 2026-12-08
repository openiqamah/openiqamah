#!/usr/bin/env node
// openiqamah validate <file|https URL> [--now <RFC 3339 time>] [--draft] [--json]

import { readFileSync } from 'node:fs';
import { checkFeed, oldestVersion } from './index.js';
import { parseInstant } from './time.js';
import { FetchError, fetchFeed } from './fetch.js';
import type { CheckResult, Problem } from './types.js';

const USAGE = `Usage: openiqamah validate <file | https URL> [--now <time>] [--draft] [--json]

Checks an Open Iqamah feed as SPEC section 4.3 says. Exit status: 0 when the feed can be used as it is,
1 when it is rejected or items are dropped, 2 for a usage error or a failed fetch.

  --now <time>  The current time (RFC 3339), to check the dates the feed covers. Default: now.
  --draft       Also read the draft of the next version, which may change until it is released.
  --json        Print the result as JSON.`;

// What is printed can come from the feed, or from the server that sent it. These characters would run as terminal
// escape sequences, start a line that looks like one of this command's own, or reorder the text (SPEC §5.3), so they
// are printed as \uXXXX escapes instead.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const escaped = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
const safe = (text: string) => text.replace(UNSAFE, escaped);
/** JSON to print. JSON.stringify escapes U+0000 to U+001F inside strings. The rest only occur inside strings too. */
const safeJson = (value: unknown) =>
  JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, escaped);

async function main(args: string[]): Promise<number> {
  const [command, target, ...rest] = args;
  if (command !== 'validate' || !target || target.startsWith('-')) {
    console.error(USAGE);
    return 2;
  }
  let now = new Date();
  let json = false;
  let draft = false;
  for (let i = 0; i < rest.length; i++) {
    const time = rest[i] === '--now' ? parseInstant(rest[i + 1] ?? '') : undefined;
    if (rest[i] === '--json') json = true;
    else if (rest[i] === '--draft') draft = true;
    else if (time) {
      now = time;
      i++;
    } else {
      console.error(USAGE);
      return 2;
    }
  }

  let bytes: Uint8Array;
  try {
    bytes = /^https?:\/\//i.test(target) ? (await fetchFeed(target)).bytes : readFileSync(target);
  } catch (e) {
    if (e instanceof FetchError && e.rule === 'size-limit') {
      const rejected = { rule: 'size-limit', path: '', message: e.message };
      return report(target, { accepted: false, rejected, schemaErrors: [], dropped: [], warnings: [], unknownJumuahDates: [] }, json, undefined);
    }
    console.error(safe(`${target}: ${e instanceof Error ? e.message : String(e)}`));
    return 2;
  }
  let result: CheckResult;
  try {
    result = checkFeed(bytes, { now, draft });
  } catch (e) {
    // A time at the very end of the calendar, whose date in the feed's time zone is past the year 9999.
    if (!(e instanceof RangeError)) throw e;
    console.error(safe(`--now: ${e.message}`));
    return 2;
  }
  return report(target, result, json, result.accepted ? oldestVersion(bytes) : undefined);
}

function report(target: string, result: CheckResult, json: boolean, oldest: string | undefined): number {
  const status = result.accepted && result.dropped.length === 0 ? 0 : 1;
  if (json) {
    const { feed: _feed, ...rest } = result;
    console.log(safeJson({ target, ...rest, ...(oldest ? { oldestVersion: oldest } : {}) }));
    return status;
  }
  const line = (kind: string, p: Problem) => console.log(safe(`  ${kind} [${p.rule}] ${p.path ? `${p.path}: ` : ''}${p.message}`));
  if (!result.accepted && result.rejected) {
    console.log(safe(`${target}: rejected`));
    if (result.schemaErrors.length) for (const p of result.schemaErrors) line('error', p);
    else line('error', result.rejected);
    return status;
  }
  console.log(safe(`${target}: ${status === 0 ? 'valid' : 'usable, with items dropped'} (version ${result.version})`));
  for (const p of result.dropped) line('dropped', p);
  for (const p of result.warnings) line('warning', p);
  if (oldest && oldest !== result.version) console.log(`  note: the feed is also valid as version ${oldest}; declaring it lets older consumers read it (rule oldest-version).`);
  return status;
}

// process.exit() at once would drop output that is still on its way to a pipe, so the status is set and the process
// ends when everything is written. Nothing should keep it alive after that; a DNS lookup that never answers would,
// so it is ended once both streams are empty.
function finish(code: number): void {
  process.exitCode = code;
  process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
}

main(process.argv.slice(2)).then(finish, (e) => {
  console.error(e);
  finish(2);
});
