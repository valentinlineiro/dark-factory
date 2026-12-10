// API keys kept in a file, for people who do not want them in their shell: <home>/keys.env, one NAME=value per line.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { KEY_ENV } from './tools.ts';

const NAMES = new Set(Object.values(KEY_ENV).flat());

/**
 * Puts the file's keys into `env`, never over one already set there. Only the names a tool reads count, and the
 * file must be private to its owner (like an ssh key): a key others can read is refused, not used.
 */
export function loadKeys(home: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const file = join(home, 'keys.env');
  if (!existsSync(file)) return [];
  if (statSync(file).mode & 0o077) throw new Error(`${file} can be read by others: run chmod 600 on it`);
  const loaded: string[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || !NAMES.has(match[1]!) || env[match[1]!]) continue;
    env[match[1]!] = match[2]!.replace(/^(["'])(.*)\1$/, '$2');
    loaded.push(match[1]!);
  }
  return loaded;
}
