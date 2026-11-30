// Publishes a verified commit, waits for the deploy, and undoes it when the deploy fails.
// What was pushed is saved first, so a killed factory resumes instead of pushing again.
import type { Deploy, Remote } from '../adapters/github.ts';
import type { Event, RunState } from '../domain/run.ts';

export type Apply = (state: RunState, event: Event) => RunState;
export interface Wait { pollMs: number; timeoutMs: number }

async function outcome(remote: Remote, commit: string, wait: Wait): Promise<Exclude<Deploy, 'pending'>> {
  const until = Date.now() + wait.timeoutMs;
  for (;;) {
    try {
      const result = remote.deploy(commit);
      if (result !== 'pending') return result;
    } catch { /* ask again until the time is up */ }
    if (Date.now() >= until) return 'unknown';
    await new Promise((resolve) => setTimeout(resolve, wait.pollMs));
  }
}

const failed = (apply: Apply, state: RunState, reason: string) => apply(state, { type: 'shipFailed', reason });

export async function ship(remote: Remote, state: RunState, apply: Apply, wait: Wait): Promise<RunState> {
  let current = state;
  try {
    const head = remote.head();
    let commit = current.pushed;
    if (!commit) {
      if (head !== current.baseCommit)
        return failed(apply, current, 'The remote branch moved since the run started. Nothing was pushed.');
      commit = remote.squash(current.baseCommit, current.commit!, `factory: ${current.goal}`);
      current = apply(current, { type: 'pushing', commit });
      remote.push(commit);
      current = apply(current, { type: 'sent' });
    } else if (head === current.baseCommit) {
      if (current.sent) return failed(apply, current,
        `${commit} was on the branch and someone removed it. The factory will not send it again.`);
      remote.push(commit); // recorded, but it never landed
      current = apply(current, { type: 'sent' });
    } else if (remote.reverts(head, current.baseCommit, commit))
      return rollback(remote, current, apply, wait, 'it had already been reverted');
    else if (head !== commit)
      return failed(apply, current, `The remote branch moved past what the factory sent (${commit}). Check it by hand.`);

    const result = await outcome(remote, commit, wait);
    if (result === 'success') return apply(current, { type: 'shipped' });
    if (result === 'failure') return rollback(remote, current, apply, wait, 'the deploy or smoke test failed');
    return failed(apply, current, `Could not tell how the deploy of ${commit} ended. The branch has it. ` +
      'Check it, then `factory ship` to keep watching or `factory rollback` to undo it.');
  } catch (error) {
    return failed(apply, current, `Shipping stopped: ${(error as Error).message}`);
  }
}

export async function rollback(remote: Remote, state: RunState, apply: Apply, wait: Wait, reason: string): Promise<RunState> {
  const pushed = state.pushed!;
  try {
    const head = remote.head();
    let undo = head;
    if (!remote.reverts(head, state.baseCommit, pushed)) {
      if (head !== pushed)
        return failed(apply, state, `Not rolled back: the branch has moved past ${pushed}. Revert it by hand.`);
      undo = remote.revert(state.baseCommit, pushed, `factory: undo "${state.goal}"`);
      remote.push(undo);
    }
    const result = await outcome(remote, undo, wait);
    const ended = result === 'success' ? 'its deploy succeeded'
      : result === 'failure' ? 'its deploy FAILED too: check production now'
      : 'its deploy could not be confirmed: check production';
    return apply(state, { type: 'rolledBack', reason: `Rolled back because ${reason}. The old code is on the branch again; ${ended}.` });
  } catch (error) {
    return failed(apply, state, `Rollback failed, the branch may still hold ${pushed}: ${(error as Error).message}`);
  }
}
