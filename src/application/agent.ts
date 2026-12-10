// One role's run, falling over to the next tool when one fails.
import { AGENT_ENV, AGENT_NETWORK, type RunContainer, type Mount } from '../adapters/docker.ts';
import { toolCommand, type ToolName } from '../adapters/tools.ts';
import { extractJson } from '../domain/criteria.ts';
import type { Role } from '../domain/run.ts';

export interface Pick { tool: ToolName; model: string; vendor: string }
export interface Attempt { tool: ToolName; model: string; ms: number; error?: string; answer?: string } // answer: only when rejected
export interface AgentDeps {
  run: RunContainer;
  /** secretEnv: keys to pass in by name. missing: the tool is set to use a key and cannot (say why). */
  home: (tool: ToolName) => { path: string; dispose: () => void; secretEnv?: string[]; missing?: string };
  picks: Pick[];
  say?: (message: string) => void; // progress, as each attempt starts and ends
}
export interface RoleRequest<T> {
  runId: string; role: Role; prompt: string; workdir: string; mounts: Mount[]; images: string[];
  timeoutMs: number; excludeVendor?: string; maxAttempts?: number; parse: (v: unknown) => T;
  nextOnTimeout?: boolean; // a tool that timed out is not tried again
}
export type RoleResult<T> =
  | { ok: true; value: T; vendor: string; attempts: Attempt[] }
  | { ok: false; reason: string; attempts: Attempt[] };

// Retrying the same tool will not help with these.
const UNAVAILABLE = /not logged in|authentication (required|failed)|model unavailable|quota|rate.?limit|usage limit|insufficient balance|out of (usage )?credits/i;

const minutes = (ms: number) => Math.round(ms / 60_000);

export async function runRole<T>(deps: AgentDeps, req: RoleRequest<T>): Promise<RoleResult<T>> {
  const attempts: Attempt[] = [];
  const max = req.maxAttempts ?? Infinity;
  const picks = deps.picks.filter((p) => p.vendor !== req.excludeVendor);
  let reason = picks.length ? 'no attempts allowed' : `no tool for the ${req.role} outside vendor ${req.excludeVendor}`;

  for (const { tool, model, vendor } of picks) {
    let rejected = ''; // why this tool's last answer was unusable: without it the retry repeats the mistake
    for (let tries = 0; tries < 2 && attempts.length < max; tries++) {
      const home = deps.home(tool);
      if (home.missing) { home.dispose(); reason = `${tool}: ${home.missing}`; break; }
      let result;
      deps.say?.(`${req.role} started: ${tool} ${model}`);
      try {
        result = await deps.run({
          name: `df-${req.runId}-${req.role}`,
          argv: toolCommand(tool, model, req.prompt + rejected, req.images, req.role === 'judge' || req.role === 'attacker' ? 'read' : 'write'),
          mounts: [...req.mounts, { host: home.path, path: '/home/agent', readOnly: false }],
          workdir: req.workdir,
          timeoutMs: req.timeoutMs,
          network: AGENT_NETWORK, env: AGENT_ENV, ...(home.secretEnv?.length ? { secretEnv: home.secretEnv } : {}),
        });
      } finally {
        home.dispose();
      }
      const attempt: Attempt = { tool, model, ms: result.ms };
      attempts.push(attempt);
      if (result.code === 0 && !result.timedOut) {
        try {
          const value = req.parse(extractJson(result.stdout));
          deps.say?.(`${req.role} finished (${minutes(result.ms)} min)`);
          return { ok: true, value, vendor, attempts };
        } catch (e) {
          attempt.error = `unusable answer: ${(e as Error).message}`;
          rejected = `\n\nYour previous answer was rejected: ${(e as Error).message}. Answer again, with that fixed.`;
          attempt.answer = result.stdout.slice(-100_000); // kept in the run log: without it a rejection cannot be explained
        }
      } else {
        // A long answer says what is wrong at the top (an unknown model, a login) and lists things after it.
        const out = (result.stdout + result.stderr).trim();
        const tail = out.length > 300 ? `${out.split('\n')[0]!.slice(0, 150)} … ${out.slice(-150)}` : out;
        attempt.error = result.timedOut ? 'timed out' : `exit ${result.code}: ${tail}`;
      }
      deps.say?.(`${req.role} failed after ${minutes(result.ms)} min: ${attempt.error.split('\n')[0]}`);
      reason = `${tool} ${model}: ${attempt.error}`;
      if (UNAVAILABLE.test(attempt.error) || (result.timedOut && req.nextOnTimeout)) break;
    }
  }
  return { ok: false, reason, attempts };
}
