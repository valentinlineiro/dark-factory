// The page's key when it must stay the same across restarts (a service): <home>/ui-key, private to its owner like keys.env.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export function keptKey(home: string): string {
  const file = join(home, 'ui-key');
  if (!existsSync(file)) {
    mkdirSync(home, { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
    chmodSync(file, 0o600);
  }
  if (statSync(file).mode & 0o077) throw new Error(`${file} can be read by others: run chmod 600 on it`);
  const key = readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error(`${file} does not hold a key: delete it and a new one is made`);
  return key;
}
