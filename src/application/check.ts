// What `factory doctor` says without asking any model: is each tool in the image, is it signed in (or keyed), and
// does every role have a tool a run could use. Same answer every time, free, no quota. `doctor --probe` asks the models.
import type { Pick } from './agent.ts';
import type { Role } from '../domain/run.ts';
import type { ToolName } from '../adapters/tools.ts';

const ROLES: Role[] = ['definer', 'builder', 'judge', 'attacker'];

export interface CheckDeps {
  /** The agent image has the program. */
  inImage: (tool: ToolName) => boolean;
  /** Why the tool cannot authenticate (what to run), or null when it can: a login in logins/<tool>, or the key's variable. */
  unauthenticated: (tool: ToolName) => string | null;
  /** Why the quota of the tool cannot be read here (its usage command is not on the PATH), or null; a tool with no quota to read is always readable. */
  unreadable: (tool: ToolName) => string | null;
}
/** What `init` and `tool add|remove` saw in dark-factory:latest when they made it final (records/image.json). */
export interface Manifest { release: string | null; layers: string; tools: string[] }

/**
 * The tools the image has, from that record, or why it cannot be trusted: nothing recorded, or the release or the added
 * tools changed since (the image is made only by `init` and `tool`, so a mismatch means one of them has not run since).
 */
export function seen(recorded: Manifest | null, now: { release: string | null; layers: string }): { tools: string[] } | { why: string } {
  if (!recorded) return { why: 'the image has not been recorded: run factory init' };
  if (recorded.release !== now.release || recorded.layers !== now.layers) return { why: 'the release or the added tools changed since the image was recorded: run factory init' };
  return { tools: recorded.tools };
}

export interface ToolStatus { tool: ToolName; ready: boolean; detail: string }
export interface Checked { tools: ToolStatus[]; problems: string[] }

export function check(deps: CheckDeps, roles: Record<Role, Pick[]>): Checked {
  const names = [...new Set(ROLES.flatMap((r) => (roles[r] ?? []).map((p) => p.tool)))];
  const tools = names.map((tool): ToolStatus => {
    if (!deps.inImage(tool)) return { tool, ready: false, detail: 'not in the agent image' };
    const why = deps.unauthenticated(tool);
    if (why) return { tool, ready: false, detail: why };
    const blind = deps.unreadable(tool); // an attempt does not start when the quota cannot be read
    return blind ? { tool, ready: false, detail: blind } : { tool, ready: true, detail: 'in the image, can authenticate' };
  });
  const ready = (pick: Pick) => tools.find((t) => t.tool === pick.tool)!.ready;
  const problems = ROLES.flatMap((role) => {
    const picks = roles[role] ?? [], usable = picks.filter(ready);
    return usable.length === 0 ? [`${role}: no tool is ready, so no run can get past it`]
      : usable.length === 1 && picks.length > 1 ? [`${role}: one tool ready, no fallback`] : [];
  });
  // The attacker may not be the builder's vendor (the builder's tool is chosen at run time), so each usable builder needs another vendor to attack it.
  for (const b of (roles.builder ?? []).filter(ready)) {
    if (!(roles.attacker ?? []).some((a) => ready(a) && a.vendor !== b.vendor)) problems.push(`attacker: no ready tool outside the builder's vendor (${b.vendor})`);
  }
  return { tools, problems: [...new Set(problems)] };
}
