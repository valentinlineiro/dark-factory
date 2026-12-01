// Run folders as the factory leaves them, for the page's tests.
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newRun, type RunState } from '../../src/domain/run.ts';

export const root = () => {
  const dir = mkdtempSync(join(tmpdir(), 'df-page-'));
  mkdirSync(join(dir, 'runs'));
  return dir;
};

export function write(dir: string, path: string, text: string) {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
}

export function fakeRun(base: string, id: string, over: Partial<RunState> = {}, at = '2026-12-01T10:00:00.000Z') {
  const dir = join(base, 'runs', id);
  mkdirSync(dir, { recursive: true });
  const state = { ...newRun(id, 'Keys move with the sound', '/code/piano-coach', 'abc', { builds: 3, agentRuns: 12, hours: 4 }, 80),
    phase: 'awaiting-approval' as const, ...over };
  write(dir, 'state.json', JSON.stringify(state));
  appendFileSync(join(dir, 'log.jsonl'), JSON.stringify({ at, kind: 'event' }) + '\n');
  write(dir, 'done/done.md', 'it works');
  write(dir, 'done/sketch.md', 'a sketch');
  write(dir, 'done/criteria.json', '[{"id":1,"kind":"test","text":"keys light","testTitle":"keys"}]');
  write(dir, 'project.json', '{"ship":{"branch":"main"}}');
  return dir;
}
