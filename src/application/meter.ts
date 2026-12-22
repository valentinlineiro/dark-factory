// Measures what each agent attempt costs: the tool's own quota reading before and after it, kept in the usage ledger.
// A reading that fails never fails the attempt: it only leaves that attempt unmeasured.
import type { ContainerRequest, RunContainer } from '../adapters/docker.ts';
import type { Window } from '../domain/quota.ts';
import type { Spent } from '../domain/usage.ts';

export interface MeterDeps {
  /**
   * The tool's limits right now, or null when it has none to read or the reading failed. It runs with the attempt's own home
   * (the mounts and key of `req`), never a second copy of the login: two copies would each refresh the token, and the last
   * one put away would keep a token the other already replaced.
   */
  read: (tool: string, req: ContainerRequest) => Promise<Window[] | null>;
  record: (line: Omit<Spent, 'at'>) => void;
  /** The network agent containers run on: only those hold a login. */
  network: string;
}

/** The tool, run and role of an attempt's container, `df-<run>-<role>`; null for anything else (a quota read, a check, the proxy). */
export function attemptOf(name: string, argv: string[]): { tool: string; run: string; role: string } | null {
  const m = /^df-(.+)-(definer|builder|judge|attacker)$/.exec(name);
  const tool = argv[0];
  return m && (tool === 'claude' || tool === 'agy') ? { tool, run: m[1]!, role: m[2]! } : null;
}

export function metered(run: RunContainer, deps: MeterDeps): RunContainer {
  return async (req) => {
    const attempt = req.network === deps.network ? attemptOf(req.name, req.argv) : null;
    if (!attempt) return run(req);
    const before = await deps.read(attempt.tool, req);
    const result = await run(req);
    const after = before ? await deps.read(attempt.tool, req) : null; // nothing to compare with: do not spend a second reading
    if (before && after) deps.record({ run: attempt.run, role: attempt.role, tool: attempt.tool, ms: result.ms, before, after });
    return result;
  };
}
