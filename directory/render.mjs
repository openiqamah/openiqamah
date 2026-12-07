// Turns the results of directory/check.mjs into Markdown, for a job summary, a pull request comment or an issue.
// The results may come from a run on someone else's pull request, and feed text is anyone's: this file reads them as
// untrusted. Every string from them is shown as inline code, which GitHub doesn't turn into links or @mentions.

const MAX_RESULTS = 500;
const MAX_PROBLEMS = 10;
// GitHub refuses a comment or issue body over 65,536 characters.
const MAX_LENGTH = 60_000;

/** Inline code for an untrusted string: one line, no backticks or control characters, at most 200 characters. */
export function code(value) {
  const text = String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/`/g, "'").trim();
  return `\`${text.length > 200 ? `${text.slice(0, 199)}…` : text || ' '}\``;
}

const isString = (v) => typeof v === 'string';

/** Checks the shape of untrusted results, keeping only known fields. Throws if they aren't results. */
export function readResults(json) {
  if (typeof json !== 'object' || json === null || json.format !== 'openiqamah-directory-results/1') {
    throw new Error('Not directory check results.');
  }
  const problems = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_PROBLEMS)
    .filter((p) => p && isString(p.rule) && isString(p.message))
    .map((p) => ({ rule: p.rule, path: isString(p.path) ? p.path : '', message: p.message }));
  return {
    mode: json.mode === 'new' ? 'new' : 'all',
    lint: (Array.isArray(json.lint) ? json.lint : []).filter(isString).slice(0, MAX_PROBLEMS),
    results: (Array.isArray(json.results) ? json.results : []).slice(0, MAX_RESULTS)
      .filter((r) => r && isString(r.website))
      .map((r) => ({
        website: r.website,
        ok: r.ok === true,
        via: r.via === 'well-known' || r.via === 'home-link' ? r.via : undefined,
        feed: isString(r.feed) ? r.feed : undefined,
        outcome: ['reject', 'drop', 'warn', 'accept'].includes(r.outcome) ? r.outcome : undefined,
        error: isString(r.error) ? r.error : undefined,
        problems: problems(r.problems),
      })),
  };
}

const OUTCOMES = {
  accept: 'valid',
  warn: 'usable, with warnings',
  drop: 'usable, but apps will leave out some items',
  reject: 'rejected: apps will not use it',
};

/** Markdown for results already read with readResults. */
export function render({ mode, lint, results }, { failingOnly = false } = {}) {
  const lines = [];
  if (lint.length) {
    lines.push('**`site/directory.json` has problems:**', '', ...lint.map((l) => `- ${code(l)}`), '');
  }
  const shown = failingOnly ? results.filter((r) => !r.ok) : results;
  if (!results.length && !lint.length) lines.push(mode === 'new' ? 'No websites added.' : 'The directory is empty.');
  for (const [i, r] of shown.entries()) {
    if (lines.join('\n').length > MAX_LENGTH) {
      lines.push(`- …and ${shown.length - i} more.`);
      break;
    }
    const found = r.feed
      ? `feed ${code(r.feed)}, found ${r.via === 'home-link' ? 'from its home page link' : 'at its well-known URL'}: ${OUTCOMES[r.outcome] ?? 'not checked'}`
      : `no feed: ${code(r.error ?? 'unknown error')}`;
    lines.push(`- ${r.ok ? '✅' : '❌'} ${code(r.website)}: ${found}`);
    for (const p of r.problems) lines.push(`  - ${code(p.rule)} ${p.path ? `${code(p.path)} ` : ''}${code(p.message)}`);
  }
  return `${lines.join('\n')}\n`;
}

// node directory/render.mjs <results.json> [--failing]: prints Markdown.
if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync, statSync } = await import('node:fs');
  const file = process.argv[2];
  if (!file || statSync(file).size > 1_048_576) throw new Error('Usage: node directory/render.mjs <results.json, at most 1 MiB> [--failing]');
  process.stdout.write(render(readResults(JSON.parse(readFileSync(file, 'utf8'))), { failingOnly: process.argv.includes('--failing') }));
}
