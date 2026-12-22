// The repositories the owner added with `factory register`: the only ones the factory clones from or pushes to.
// Only that command writes it, after the GitHub App has shown the repository is installed; no run, agent or project file does.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const file = (home: string) => join(home, 'registered.json');

/** `owner/name` of each registered repository; none when nothing was registered. */
export function registered(home: string): string[] {
  if (!existsSync(file(home))) return [];
  const list = JSON.parse(readFileSync(file(home), 'utf8'));
  if (!Array.isArray(list) || !list.every((s) => typeof s === 'string')) throw new Error(`${file(home)} must be a list of owner/name`);
  return list;
}

export function saveRegistered(home: string, list: string[]): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(file(home), JSON.stringify([...new Set(list)].sort(), null, 2) + '\n');
}
