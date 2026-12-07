// Copies the browser half of the built library to site/lib/openiqamah/, where the validator and converter pages
// load it. Run after `npm run build`; CI fails if the committed copy differs from a fresh build.
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(root, 'dist');
const out = join(root, '..', 'site', 'lib', 'openiqamah');
// fetch.js and cli.js need Node.
const nodeOnly = new Set(['fetch.js', 'cli.js']);

rmSync(out, { recursive: true, force: true });
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.js') || nodeOnly.has(entry.name)) continue;
  const from = join(entry.parentPath, entry.name);
  const to = join(out, from.slice(dist.length + 1));
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
}
