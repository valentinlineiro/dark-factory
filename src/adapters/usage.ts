// The ledger of what attempts cost: append-only, outside runs/, like the record of what shipped.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Spent } from '../domain/usage.ts';

const file = (root: string) => join(root, 'records/usage.jsonl');

export function appendUsage(root: string, line: Omit<Spent, 'at'>): void {
  mkdirSync(join(root, 'records'), { recursive: true });
  appendFileSync(file(root), JSON.stringify({ at: new Date().toISOString(), ...line }) + '\n');
}

export function readUsage(root: string): Spent[] {
  try { return readFileSync(file(root), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
