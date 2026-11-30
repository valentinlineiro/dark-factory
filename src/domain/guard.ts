// Rules that stop a build from passing by changing what judges it.
import { stripVTControlCharacters } from 'node:util'; // pure string function, no I/O

export function changedFrozen(frozen: Record<string, string>, current: Record<string, string>): string[] {
  return [...new Set([...Object.keys(frozen), ...Object.keys(current)])]
    .filter((path) => frozen[path] !== current[path])
    .sort();
}

const skips = (content: string) => content.match(/\.skip\(|\.only\(|\.todo\(|\bxit\(|\bxdescribe\(/g)?.length ?? 0;

export function testTampering(before: Record<string, string>, after: Record<string, string>) {
  const violations: string[] = [];
  const modified: string[] = [];
  for (const [path, content] of Object.entries(before)) {
    if (!(path in after)) violations.push(`${path}: test file deleted`);
    else if (after[path] !== content) modified.push(path);
  }
  for (const [path, content] of Object.entries(after)) {
    if (skips(content) > skips(before[path] ?? '')) violations.push(`${path}: tests skipped or narrowed`);
  }
  return { violations: violations.sort(), modified: modified.sort() };
}

export function countTests(output: string, pattern: string): number {
  const matches = [...stripVTControlCharacters(output).matchAll(new RegExp(pattern, 'g'))];
  if (matches.length === 0) throw new Error(`no test count matching ${pattern}`);
  return matches.reduce((sum, m) => sum + Number(m[1]), 0);
}
