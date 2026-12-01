// What a run is waiting for from the user. Pure.
import type { RunState } from '../domain/run.ts';

export type Need = 'approval' | 'answer' | 'ship' | 'test-fix' | 'stopped-ship' | 'verdict' | 'resume';

/** busy: a live process holds the run. entries: its log. */
export function needOf(state: RunState, entries: { kind: string }[], busy: boolean): Need | null {
  if (busy) return null;
  switch (state.phase) {
    case 'awaiting-approval': return 'approval';
    case 'escalated': {
      const kind = state.escalation!.kind;
      if (kind === 'faulty-test') return 'test-fix';
      if (kind === 'protected' || kind === 'confidence') return 'ship';
      return kind === 'ship' ? 'stopped-ship' : 'answer';
    }
    case 'shipped': case 'reverted': case 'preview':
      return entries.some((e) => e.kind === 'verdict') ? null : 'verdict';
    default: return 'resume';
  }
}
