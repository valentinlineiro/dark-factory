// The track record: every confidence number next to what happened to it. Append-only, outside runs/.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Line {
  at: string; run: string; project: string; goal: string; event: 'decision' | 'rollback' | 'verdict';
  confidence: number | null; threshold: number | null; decidedBy: 'factory' | 'user' | null;
  commit: string | null; verdict: 'yes' | 'no' | null;
}
export interface Band { yes: number; no: number; rolledBack: number; unknown: number }

const file = (root: string) => join(root, 'records/ship.jsonl');

export function appendRecord(root: string, line: Omit<Line, 'at'>): void {
  mkdirSync(join(root, 'records'), { recursive: true });
  appendFileSync(file(root), JSON.stringify({ at: new Date().toISOString(), ...line }) + '\n');
}

export function readRecord(root: string): Line[] {
  try { return readFileSync(file(root), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

const bandOf = (confidence: number | null) => confidence === null ? 'none'
  : confidence < 50 ? '0-49' : confidence < 80 ? '50-79' : confidence < 90 ? '80-89' : '90-100';

/** What happened to the changes that shipped, by confidence. No answer is unknown, never a yes. */
export function summary(lines: Line[]): Record<string, Band> {
  const bands: Record<string, Band> = Object.fromEntries(['0-49', '50-79', '80-89', '90-100', 'none']
    .map((name) => [name, { yes: 0, no: 0, rolledBack: 0, unknown: 0 }]));
  for (const run of new Set(lines.map((l) => l.run))) {
    const own = lines.filter((l) => l.run === run);
    const decision = own.filter((l) => l.event === 'decision' && l.commit).at(-1);
    if (!decision) continue;
    const band = bandOf(decision.confidence);
    const verdict = own.filter((l) => l.event === 'verdict').at(-1)?.verdict;
    if (own.some((l) => l.event === 'rollback')) bands[band].rolledBack++;
    else bands[band][verdict ?? 'unknown']++;
  }
  return bands;
}

/** Unattended shipping is earned: `needed` runs of this project shipped at or above the threshold and
 *  confirmed `yes`, and none at or above it was rolled back or answered `no`. No verdict is not a yes. */
export function earnedAutonomy(lines: Line[], project: string, threshold: number, needed: number): boolean {
  let good = 0;
  for (const run of new Set(lines.filter((l) => l.project === project).map((l) => l.run))) {
    const own = lines.filter((l) => l.run === run);
    const decision = own.filter((l) => l.event === 'decision' && l.commit).at(-1);
    if (!decision || decision.confidence === null || decision.confidence < threshold) continue;
    const verdict = own.filter((l) => l.event === 'verdict').at(-1)?.verdict;
    if (own.some((l) => l.event === 'rollback') || verdict === 'no') return false;
    if (verdict === 'yes') good++;
  }
  return good >= needed;
}
