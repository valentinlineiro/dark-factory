import { readRecord, summary } from '../adapters/record.ts';
import { readRuns } from '../adapters/store.ts';
import { touches } from '../domain/touches.ts';
import type { RecordView } from './sheet-types.ts';

export function recordView(root: string): RecordView {
  return {
    bands: Object.entries(summary(readRecord(root))).map(([band, counts]) => ({ band, ...counts })),
    runs: readRuns(root).map(({ state, entries, handShipped }) => {
      const { total, afterApproval } = touches(entries, handShipped);
      return { id: state.id, project: state.repo.split('/').at(-1)!, phase: state.phase, touches: total, afterApproval,
        activeMin: Math.round(state.activeMs / 60_000) };
    }),
  };
}
