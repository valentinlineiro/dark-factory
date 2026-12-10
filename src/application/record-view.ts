import { readRecord, summary } from '../adapters/record.ts';
import { readRuns } from '../adapters/store.ts';
import { northStar } from '../domain/star.ts';
import { touches } from '../domain/touches.ts';
import type { RecordView } from './sheet-types.ts';

export function recordView(root: string): RecordView {
  const lines = readRecord(root), facts: Parameters<typeof northStar>[0] = [];
  const runs = readRuns(root).map(({ state, entries, handShipped }) => {
    const { total, afterApproval } = touches(entries, handShipped);
    const own = lines.filter((l) => l.run === state.id);
    facts.push({ phase: state.phase, afterApproval, verdict: own.filter((l) => l.event === 'verdict').at(-1)?.verdict ?? null,
      rolledBack: own.some((l) => l.event === 'rollback') });
    return { id: state.id, project: state.repo.split('/').at(-1)!, phase: state.phase, touches: total, afterApproval,
      activeMin: Math.round(state.activeMs / 60_000) };
  });
  return {
    star: northStar(facts),
    bands: Object.entries(summary(lines)).map(([band, counts]) => ({ band, ...counts })),
    runs,
  };
}
