// The attack, the push and the record of what happened.
import { basename } from 'node:path';
import { PROOF, limitReached, type Event, type RunState } from '../domain/run.ts';
import { attack } from './attack.ts';
import { ship } from './ship.ts';
import { appendRecord, earnedAutonomy, readRecord, type Line } from '../adapters/record.ts';
import { apply, charged, gaveUp, project, reporter, verifyDeps, type Deps } from './context.ts';

export const SHIP_WAIT = { pollMs: 20_000, timeoutMs: 30 * 60_000 };

export async function attacking(deps: Deps, dir: string, state: RunState): Promise<RunState> {
  const limit = limitReached(state);
  if (limit) return apply(dir, state, { type: 'limit', role: 'attacker', reason: limit });
  const started = Date.now();
  const settings = project(dir);
  const earned = earnedAutonomy(readRecord(deps.root), basename(state.repo), state.threshold!, PROOF);
  const outcome = await attack({ ...verifyDeps(deps, dir), attackerPicks: deps.settings.roles.attacker },
    dir, state, settings, settings.ship!.protected ?? [], earned);
  const after = charged(dir, state, 'attacker', outcome.attempts, Date.now() - started);
  if ('noTool' in outcome) return apply(dir, after, gaveUp(after, 'attacker', outcome.noTool));
  return apply(dir, after, { ...outcome.event, earned });
}

/** Applies a ship's events, saying each: the wait for a deploy is otherwise silent. */
export const shipApply = (deps: Deps, dir: string) => (state: RunState, event: Event): RunState => {
  const next = apply(dir, state, event);
  const said = event.type === 'pushing' ? `pushing ${event.commit.slice(0, 8)}`
    : event.type === 'sent' ? 'pushed; waiting for the deploy workflow'
    : event.type === 'shipped' ? 'shipped'
    : event.type === 'shipFailed' || event.type === 'rolledBack' ? event.reason : null;
  if (said) reporter(deps, dir)(said);
  return next;
};

export const shipping = (deps: Deps, dir: string, state: RunState): Promise<RunState> =>
  ship(deps.remote(dir, state), state, shipApply(deps, dir), SHIP_WAIT);

export function record(deps: Deps, dir: string, state: RunState, event: Line['event'], verdictValue: Line['verdict'] = null): void {
  appendRecord(deps.root, {
    run: state.id, project: basename(state.repo), goal: state.goal, event, confidence: state.confidence,
    threshold: state.threshold, decidedBy: state.decidedBy,
    commit: state.sent ? state.pushed : null, verdict: verdictValue,
  });
}
