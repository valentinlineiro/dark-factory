// Rules that stop a build from passing by changing what judges it.
import { stripVTControlCharacters } from 'node:util'; // pure string function, no I/O

export function changedFrozen(frozen: Record<string, string>, current: Record<string, string>): string[] {
  return [...new Set([...Object.keys(frozen), ...Object.keys(current)])]
    .filter((path) => frozen[path] !== current[path])
    .sort();
}

// Ways to keep a test from failing without deleting it. A line reader, not a parser: it cannot see an early return.
const skips = (content: string) =>
  content.match(/\.(?:skip|only|todo|fixme)(?=\s*(?:\(|\.each\b|;|$))|\btest\.fail\(|\bit\.fails\b|\bx(?:it|test|describe)\(/g)?.length ?? 0;
const titles = (content: string) =>
  new Set([...content.matchAll(/\b(?:test|it)(?:\.\w+)*\(\s*(['"`])(.+?)\1/g)].map((m) => m[2]!));
const assertions = (content: string) => content.match(/\bexpect\s*[(.]|\bassert\b\s*[(.]/g)?.length ?? 0;

export function testTampering(before: Record<string, string>, after: Record<string, string>) {
  const violations: string[] = [];
  const modified: string[] = [];
  const kept = new Set(Object.values(after).flatMap((c) => [...titles(c)])); // a test moved to another file is kept
  // What the judge is told, computed here and not by the builder. A redesign may do both, so they do not fail the build.
  const weakened: string[] = [];
  for (const [path, content] of Object.entries(before)) {
    if (!(path in after)) { violations.push(`${path}: test file deleted`); continue; }
    if (after[path] === content) continue;
    modified.push(path);
    for (const title of titles(content)) if (!kept.has(title)) weakened.push(`${path}: test "${title}" removed or renamed`);
    const was = assertions(content), now = assertions(after[path]!);
    if (was > 0 && now === 0) violations.push(`${path}: no assertions left`);
    else if (now < was) weakened.push(`${path}: assertions ${was} -> ${now}`);
  }
  for (const [path, content] of Object.entries(after)) {
    if (skips(content) > skips(before[path] ?? '')) violations.push(`${path}: tests skipped or narrowed`);
  }
  return { violations: violations.sort(), modified: modified.sort(), weakened: weakened.sort() };
}

export function countTests(output: string, pattern: string): number {
  const matches = [...stripVTControlCharacters(output).matchAll(new RegExp(pattern, 'g'))];
  if (matches.length === 0) throw new Error(`no test count matching ${pattern}`);
  return matches.reduce((sum, m) => sum + Number(m[1]), 0);
}
