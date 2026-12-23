// Compiles src/ to plain JavaScript in <outdir>: scripts/compile.ts <outdir>
// Node strips the types of every file it loads, on every start (~90 ms for this CLI); a release ships them already stripped.
// Same tree, same relative paths, only .ts becomes .js (imports, the CLI's own path, the text that names it).
import { stripTypeScriptTypes } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const out = process.argv[2];
if (!out) { console.error('usage: scripts/compile.ts <outdir>'); process.exit(1); }
const src = new URL('../src/', import.meta.url).pathname;

for (const entry of readdirSync(src, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
  const from = join(entry.parentPath, entry.name);
  const to = join(out, from.slice(src.length)).replace(/\.ts$/, '.js');
  // 'strip' keeps every line and column where they were, so stack traces still point at the source.
  const js = stripTypeScriptTypes(readFileSync(from, 'utf8'), { mode: 'strip' }).replace(/\.ts(?=['"`])/g, '.js');
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, js, { mode: statSync(from).mode }); // cli.js stays executable: it is what `factory` points at
}
