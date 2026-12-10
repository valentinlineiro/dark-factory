// Frees disk from finished runs: the checkouts and installs a run leaves behind. What the page and
// the record read (state, log, criteria, screenshots) and what a rollback needs (host.git) stay.
import { lstatSync, readdirSync, rmSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { holder } from './lock.ts';
import { loadState } from './store.ts';

const FINISHED = ['shipped', 'reverted', 'stopped'];
const DAY = 86_400_000;

const sizeOf = (path: string): number => {
  const s = lstatSync(path);
  return s.isDirectory() ? readdirSync(path).reduce((n, f) => n + sizeOf(join(path, f)), 0) : s.size;
};
const exists = (path: string) => { try { lstatSync(path); return true; } catch { return false; } };

/** What a finished run can lose: its working copies, and the source and installs under out/. */
const heavy = (dir: string): string[] => [
  join(dir, 'work'), join(dir, 'try'),
  ...(exists(join(dir, 'out')) ? readdirSync(join(dir, 'out')).flatMap((step) => ['src', 'repo'].map((d) => join(dir, 'out', step, d))) : []),
].filter(exists);

export interface Pruned { run: string; bytes: number; paths: string[] }

/** Runs finished more than `days` ago and held by nobody. With `dry`, only says what it would remove. */
export function prune(root: string, { days, dry = false, now = Date.now() }: { days: number; dry?: boolean; now?: number }): Pruned[] {
  const runs = join(root, 'runs');
  if (!exists(runs)) return [];
  return readdirSync(runs).sort().flatMap((id) => {
    const dir = join(runs, id);
    try {
      if (!lstatSync(dir).isDirectory() || holder(dir) !== null) return [];
      if (!FINISHED.includes(loadState(dir).phase) || now - lstatSync(join(dir, 'state.json')).mtimeMs < days * DAY) return [];
    } catch { return []; } // no state yet, or unreadable: not ours to judge
    const paths = heavy(dir);
    const bytes = paths.reduce((n, p) => n + sizeOf(p), 0);
    if (!dry) for (const p of paths) rmSync(p, { recursive: true, force: true });
    return paths.length ? [{ run: id, bytes, paths }] : [];
  });
}


/** Gigabytes free where the runs live. */
export const freeGb = (root: string): number => { const { bavail, bsize } = statfsSync(root); return Math.floor(bavail * bsize / 1e9); };

/**
 * Makes sure `needGb` are free, pruning finished runs older than `days` once if they are not.
 * Throws when that is not enough. Returns what it pruned.
 */
export function ensureRoom(root: string, needGb: number, { days = 14, free = freeGb }: { days?: number; free?: (root: string) => number } = {}): Pruned[] {
  if (free(root) >= needGb) return [];
  const pruned = prune(root, { days });
  const now = free(root);
  if (now < needGb)
    throw new Error(`only ${now} GB free, and a run needs ${needGb}: "factory prune --days 1" frees more, or lower limits.minFreeGb`);
  return pruned;
}
