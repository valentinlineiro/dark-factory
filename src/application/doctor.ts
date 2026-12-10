// Asks each configured tool and model one trivial question, the way a run would, so a model that
// was withdrawn or a quota that ran out shows up before a run is started, not an hour into it.
import { runRole, type AgentDeps, type Pick } from './agent.ts';
import type { Role } from '../domain/run.ts';

export interface Probe { role: Role; pick: Pick; ok: boolean; ms: number; reason: string }
export interface Findings { probes: Probe[]; problems: string[] }

const ROLES: Role[] = ['definer', 'builder', 'judge', 'attacker'];
const read = (role: Role) => role === 'judge' || role === 'attacker'; // the same split as toolCommand's access

export async function doctor(deps: Omit<AgentDeps, 'picks'>, roles: Record<Role, Pick[]>, timeoutMs = 120_000): Promise<Findings> {
  const seen = new Map<string, Probe>(); // one question per tool, model and kind of access, whatever role asks
  const probes: Probe[] = [];
  for (const role of ROLES) for (const pick of roles[role] ?? []) {
    const key = `${pick.tool} ${pick.model} ${read(role)}`;
    let probe = seen.get(key);
    if (!probe) {
      const r = await runRole({ ...deps, picks: [pick] }, {
        runId: 'doctor', role, prompt: 'Reply with only this JSON and nothing else: {"ok":true}', workdir: '/tmp', mounts: [], images: [],
        timeoutMs, maxAttempts: 1, parse: (v) => { if ((v as { ok?: unknown })?.ok !== true) throw new Error('unexpected answer'); return true; },
      });
      probe = { role, pick, ok: r.ok, ms: r.attempts[0]?.ms ?? 0, reason: r.ok ? '' : r.reason.replace(/\s+/g, ' ').slice(0, 160) };
      seen.set(key, probe);
    }
    probes.push({ ...probe, role });
  }
  const problems = ROLES.flatMap((role) => {
    const working = probes.filter((p) => p.role === role && p.ok).length;
    return working === 0 ? [`${role}: no tool works, so no run can get past it`]
      : working === 1 && (roles[role]?.length ?? 0) > 1 ? [`${role}: one tool left, no fallback`] : [];
  });
  return { probes, problems };
}

export interface Stamp { at: string; roles: string; problems: string[] }
const WEEK = 7 * 86_400_000;

/** What `doctor` leaves behind: when it ran, for which tools and models, and what it found. */
export const stamp = (roles: Record<Role, Pick[]>, findings: Findings, now = Date.now()): Stamp =>
  ({ at: new Date(now).toISOString(), roles: JSON.stringify(roles), problems: findings.problems });

/** A line to show before work starts when the last `doctor` cannot be relied on; null when it can. */
export function staleness(last: Stamp | null, roles: Record<Role, Pick[]>, now = Date.now()): string | null {
  if (!last) return 'Tools not checked yet: run "factory doctor".';
  if (last.roles !== JSON.stringify(roles)) return 'The tools or models changed since "factory doctor" last ran: run it again.';
  if (now - Date.parse(last.at) > WEEK) return `"factory doctor" last ran on ${last.at.slice(0, 10)}: run it again.`;
  return last.problems.length ? `"factory doctor" found: ${last.problems.join('; ')}.` : null;
}
