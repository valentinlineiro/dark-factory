// Before a run starts: would it finish inside the subscription, leaving the owner's reserve? Blocks `approve` when it would not.
import { forecast, type Pick, type Reading } from '../domain/forecast.ts';
import type { Cost } from '../domain/usage.ts';

export interface FitDeps {
  /** The tool's limits now: 'free' when it has none to read, null when the reading failed. */
  read: (tool: string) => Promise<Reading>;
  costs: Cost[];
  reserve: number;
}

/** The message that stops the approval, or null when the run fits. `attempts`: the most agent attempts the run may use. */
export async function fits(deps: FitDeps, roles: Record<string, Pick[]>, attempts: number): Promise<string | null> {
  const tools = [...new Set(Object.values(roles).flatMap((picks) => picks.map((p) => p.tool)))];
  const readings: Record<string, Reading> = {};
  await Promise.all(tools.map(async (tool) => { readings[tool] = await deps.read(tool).catch(() => null); })); // each reading is a few seconds of network
  const short = forecast(roles, readings, deps.costs, attempts, deps.reserve);
  return short.length ? `Not approved: the quota would not cover this run and keep your ${deps.reserve}% reserve.\n${short.join('\n')}\nSee factory quota.` : null;
}
