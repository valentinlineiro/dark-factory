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
