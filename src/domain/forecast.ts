// Whether what is left of a subscription covers an attempt, or a whole run, and still leaves the owner's reserve. Pure.
// A reading that is missing or says nothing about the model is "unknown", and unknown never lets anything through.
import type { Window } from './quota.ts';
import type { Cost } from './usage.ts';

/** What the owner keeps for their own use, in percent of the week (settings: limits.quotaReserve). */
export const RESERVE = 20;
/**
 * Percent of a limit one attempt is assumed to use until some are measured. ponytail: a guess that errs high; the ledger replaces it
 * per tool, role and limit as attempts are measured.
 */
const PRIOR: Record<string, number> = { weekly: 2, 'five-hour': 8 };

/** Whether a limit covers the model: all models, or a group or family named in the limit's scope (agy "Claude and GPT models", claude "Opus"). */
export function covers(w: Window, model: string): boolean {
  const names = w.scope.toLowerCase().split(/\s+/).filter((n) => n && !['and', 'models', 'model', 'only'].includes(n)); // '' would match every model
  return w.scope === 'all models' || names.some((n) => model.toLowerCase().includes(n));
}

// The tool's own words, shown to the owner: no control characters.
const when = (w: Window) => (w.resets ? `, resets ${w.resets.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')}` : '');

/** Why an attempt on this model must not start now, or null. `windows` null: the reading failed. */
export function refusal(windows: Window[] | null, model: string, reserve = RESERVE): string | null {
  if (!windows) return 'quota unreadable, so it is treated as spent';
  const own = windows.filter((w) => covers(w, model));
  if (!own.length) return `quota says nothing about ${model}`;
  for (const w of own) {
    if (w.left === null) continue; // switched off: no limit
    if (w.window === 'weekly' && w.left < reserve) return `quota reserve reached: ${w.scope} weekly ${w.left}% left, reserve ${reserve}%${when(w)}`;
    if (w.window === 'five-hour' && w.left === 0) return `quota spent: ${w.scope} five-hour 0% left${when(w)}`;
  }
  return null;
}

/** A tool with nothing to read ('free') or its limits (null: the reading failed). */
export type Reading = Window[] | null | 'free';
export interface Pick { tool: string; model: string }

/** Attempts a role must have measured before its mean outweighs the assumption: whole-percent readings make a few attempts read 0. */
const ENOUGH = 5;

/** Percent of a limit one attempt of the tool costs: the worst measured role once it has enough attempts, else at least the assumption. */
function perAttempt(tool: string, w: Window, costs: Cost[]): { pct: number; measured: boolean } {
  const own = costs.filter((c) => c.tool === tool && c.scope === w.scope && c.window === w.window);
  const worst = Math.max(0, ...own.map((c) => c.mean)), prior = PRIOR[w.window] ?? 0;
  const known = own.length > 0 && own.every((c) => c.attempts >= ENOUGH);
  return known ? { pct: worst, measured: true } : { pct: Math.max(worst, prior), measured: false };
}

/**
 * Why a run of up to `attempts` attempts does not fit one tool, or null. The whole bound is charged to each tool: the run may need
 * the tool for every attempt when the others fail, and what is left over beyond the reserve has to cover that.
 */
export function shortfall(pick: Pick, reading: Reading | undefined, costs: Cost[], attempts: number, reserve = RESERVE): string | null {
  if (reading === 'free') return null;
  if (!reading) return `${pick.tool}: quota unreadable`;
  const weekly = reading.filter((w) => covers(w, pick.model) && w.window === 'weekly' && w.left !== null);
  if (!weekly.length) return `${pick.tool} ${pick.model}: quota says nothing about it`;
  for (const w of weekly) {
    const { pct, measured } = perAttempt(pick.tool, w, costs);
    const need = attempts * pct;
    if (w.left! - need < reserve)
      return `${pick.tool} ${pick.model}: ${w.scope} weekly ${w.left}% left; up to ${attempts} attempts × ${pct.toFixed(2)}% (${measured ? 'measured' : 'assumed'}) = ${need.toFixed(0)}%, reserve ${reserve}%${when(w)}`;
  }
  return null;
}

/** For each role with no tool that fits, why not tool by tool; empty when every role has one. */
export function forecast(roles: Record<string, Pick[]>, readings: Record<string, Reading>, costs: Cost[], attempts: number, reserve = RESERVE): string[] {
  const out: string[] = [];
  for (const [role, picks] of Object.entries(roles)) {
    const why = picks.map((p) => shortfall(p, readings[p.tool], costs, attempts, reserve));
    if (why.every((w) => w !== null)) out.push(`${role}: no tool fits the quota\n  ${why.join('\n  ')}`);
  }
  return out;
}
