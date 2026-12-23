import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attemptOf, metered, type MeterDeps } from '../src/application/meter.ts';
import { costs, used, type Spent } from '../src/domain/usage.ts';
import type { Window } from '../src/domain/quota.ts';
import type { ContainerRequest, ContainerResult } from '../src/adapters/docker.ts';
import { appendUsage, readUsage } from '../src/adapters/usage.ts';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const win = (left: number | null, window = 'weekly', scope = 'all models'): Window => ({ scope, window, left, resets: null });
const request = (name: string, argv = ['claude', '-p', 'x'], network = 'df-agents'): ContainerRequest =>
  ({ name, argv, mounts: [{ host: '/h', path: '/home/agent', readOnly: false }], workdir: '/w', timeoutMs: 1, network });
const result: ContainerResult = { code: 0, stdout: '', stderr: '', ms: 5000, timedOut: false };

function world(readings: (Window[] | null)[]) {
  const log: string[] = [], recorded: Omit<Spent, 'at'>[] = [], reads = [...readings];
  const run = async (req: ContainerRequest) => { log.push(`run ${req.name}`); return result; };
  const deps: MeterDeps = { network: 'df-agents', reserve: 20, read: async (tool) => { log.push(`read ${tool}`); return reads.shift() ?? null; }, recent: async (tool) => { log.push(`recent ${tool}`); return reads.shift() ?? null; }, record: (l) => recorded.push(l) };
  return { log, recorded, run: metered(run, deps) };
}

test('shouldReadTheQuotaBeforeAndAfterAnAttemptWithItsOwnHomeAndKeepTheDifference', async () => {
  const w = world([[win(80)], [win(77)]]);
  assert.equal(await w.run(request('df-2026-12-22-x-builder')), result);
  assert.deepEqual(w.log, ['recent claude', 'run df-2026-12-22-x-builder', 'read claude']);
  assert.deepEqual(w.recorded.map((r) => [r.run, r.role, r.tool, r.ms]), [['2026-12-22-x', 'builder', 'claude', 5000]]);
});

test('shouldLeaveAnythingThatIsNotAnAgentAttemptAloneAndNeverMeasureTheMeasuring', async () => {
  const w = world([]);
  for (const req of [request('df-quota-claude'), request('df-run-builder', ['opencode']), request('df-run-builder', ['claude'], 'bridge'), request('df-egress')]) await w.run(req);
  assert.deepEqual(w.log.filter((l) => l.startsWith('read')), []);
  assert.equal(w.recorded.length, 0);
  assert.equal(attemptOf('df-doctor-judge', ['agy'])?.run, 'doctor');
});

test('shouldNotStartTheAttemptWhenTheQuotaCannotBeReadAndSayQuotaSoTheRoleMovesOn', async () => {
  const w = world([null]);
  const r = await w.run(request('df-r-judge'));
  assert.deepEqual([r.code, r.ms, w.log], [75, 0, ['recent claude']]);
  assert.match(r.stderr, /quota/i);
  assert.equal(w.recorded.length, 0);
});

test('shouldNotStartTheAttemptWhenTheWeekIsBelowTheReserveForItsModelOnly', async () => {
  const agy = (name: string, model: string) => request(name, ['agy', '-p', 'x', '--model', model]);
  const gemini = (left: number) => ({ scope: 'Gemini Models', window: 'weekly', left, resets: '2026-12-23T08:31:25Z' });
  const other = { scope: 'Claude Models', window: 'weekly', left: 100, resets: null };
  const low = world([[gemini(19), other]]);
  const r = await low.run(agy('df-r-builder', 'gemini-4-neon-high'));
  assert.deepEqual([r.code, low.log], [75, ['recent agy']]);
  assert.match(r.stderr, /quota reserve reached: Gemini Models weekly 19% left, reserve 20%, resets 2026-12-23/);
  const fine = world([[gemini(19), other], [gemini(19), other]]);
  assert.equal(await fine.run(agy('df-r-builder', 'claude-opus')), result); // the Gemini week says nothing about a Claude model
});

test('shouldCountOnlyTheLimitsThatFellBetweenTheTwoReadings', () => {
  const m = used({ before: [win(80), win(50, 'five-hour'), win(null, 'x'), win(10, 'gone')], after: [win(77), win(60, 'five-hour'), win(null, 'x')] });
  assert.deepEqual([...m.values()], [3]); // the five-hour window went up (it reset), the off one and the missing one say nothing
});

test('shouldAverageTheSumSoWholePercentReadingsDoNotRoundEachAttemptToZero', () => {
  const line = (before: number, after: number, role = 'builder'): Spent => ({ at: '', run: 'r', role, tool: 'claude', ms: 1, before: [win(before)], after: [win(after)] });
  const [c] = costs([line(90, 90), line(90, 89), line(89, 89), line(89, 88)]);
  assert.deepEqual([c!.attempts, c!.mean], [4, 0.5]);
  assert.equal(costs([line(90, 90), line(90, 88, 'judge')]).length, 2); // by role
});

test('shouldKeepWhatWasMeasuredInTheLedgerAcrossRuns', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-usage-'));
  assert.deepEqual(readUsage(root), []);
  appendUsage(root, { run: 'r', role: 'builder', tool: 'claude', ms: 1, before: [win(5)], after: [win(4)] });
  const [one] = readUsage(root);
  assert.deepEqual([one!.run, one!.before[0]!.left, one!.after[0]!.left], ['r', 5, 4]);
});

test('shouldSkipTornLinesWhenReadingTheLedger', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-usage-'));
  appendUsage(root, { run: 'a', role: 'builder', tool: 'claude', ms: 1, before: [win(50)], after: [win(48)] });
  appendFileSync(join(root, 'records/usage.jsonl'), '{"at":"2026-12-22T00:');
  assert.equal(readUsage(root).length, 1);
});

test('shouldReuseARecentReadingBeforeTheAttemptButReadAgainAfterIt', async () => {
  const w = world([[win(80)], [win(77)]]);
  await w.run(request('df-r-builder'));
  assert.deepEqual(w.log, ['recent claude', 'run df-r-builder', 'read claude']); // the after reading is always new: it is what the attempt cost
});
