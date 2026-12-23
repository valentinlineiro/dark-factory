// What the approval would say about the quota, from the readings already kept: the page shows it before the user clicks.
import { forecast, RESERVE, type Pick, type Reading } from '../domain/forecast.ts';
import type { Cost } from '../domain/usage.ts';
import type { ForecastView, QuotaView } from './sheet-types.ts';

export interface ForecastData {
  roles: Record<string, Pick[]>; costs: Cost[]; quota: QuotaView; reserve?: number;
  /** Tools with no limits to read (they cost nothing against a subscription). */
  free: (tool: string) => boolean;
}

/** `attempts`: the most agent attempts the run may still use. A tool with no kept reading counts as unreadable: it never lets a run through. */
export function forecastView(data: ForecastData, attempts: number): ForecastView {
  const tools = [...new Set(Object.values(data.roles).flatMap((picks) => picks.map((p) => p.tool)))];
  const readings: Record<string, Reading> = {};
  const used: string[] = [];
  for (const tool of tools) {
    if (data.free(tool)) { readings[tool] = 'free'; continue; }
    const kept = data.quota.tools.find((t) => t.tool === tool);
    readings[tool] = kept?.windows ?? null;
    if (kept) used.push(kept.at);
  }
  const lines = forecast(data.roles, readings, data.costs, attempts, data.reserve ?? data.quota.reserve ?? RESERVE);
  return { fits: lines.length === 0, lines, readAt: used.sort()[0] ?? null };
}
