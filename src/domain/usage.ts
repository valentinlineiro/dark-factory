// What each agent attempt cost, from the quota the tool reported before and after it. Pure.
import type { Window } from './quota.ts';

export interface Spent {
  at: string; run: string; role: string; tool: string; ms: number;
  before: Window[]; after: Window[];
}
export interface Cost { tool: string; role: string; scope: string; window: string; attempts: number; mean: number }

const key = (w: Window) => `${w.scope}\u0000${w.window}`;

/**
 * Percent of each limit one attempt used: before minus after. A window that went up between the two readings was reset
 * meanwhile, and one that is off or unreadable says nothing: neither is counted.
 */
export function used(line: Pick<Spent, 'before' | 'after'>): Map<string, number> {
  const after = new Map(line.after.map((w) => [key(w), w]));
  const out = new Map<string, number>();
  for (const b of line.before) {
    const a = after.get(key(b));
    if (b.left === null || !a || a.left === null || a.left > b.left) continue;
    out.set(key(b), b.left - a.left);
  }
  return out;
}

/** Mean percent per attempt by tool, role and limit. The mean of the sum, not the median: the readings are whole percents, so one attempt rounds, many do not. */
export function costs(lines: Spent[]): Cost[] {
  const groups = new Map<string, Cost & { total: number }>();
  for (const line of lines) for (const [k, delta] of used(line)) {
    const [scope, window] = k.split('\u0000') as [string, string];
    const id = `${line.tool}\u0000${line.role}\u0000${k}`;
    const g = groups.get(id) ?? { tool: line.tool, role: line.role, scope, window, attempts: 0, mean: 0, total: 0 };
    g.attempts++; g.total += delta; g.mean = g.total / g.attempts;
    groups.set(id, g);
  }
  return [...groups.values()].map(({ total: _, ...c }) => c).sort((a, b) => `${a.tool}${a.role}${a.window}`.localeCompare(`${b.tool}${b.role}${b.window}`));
}
