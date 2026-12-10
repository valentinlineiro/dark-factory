import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prune } from '../src/adapters/prune.ts';

const DAY = 86_400_000;

/** A run folder in the given phase, last touched `age` days ago, with a checkout and an install. */
function run(root: string, id: string, phase: string, age: number, lock?: number) {
  const dir = join(root, 'runs', id);
  for (const d of ['work', 'out/verify/src', 'out/verify/results/shots/ipad', 'host.git']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'work/big.bin'), 'x'.repeat(1000));
  writeFileSync(join(dir, 'out/verify/results/shots/ipad/a.png'), 'png');
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ phase }));
  if (lock !== undefined) writeFileSync(join(dir, 'lock'), String(lock));
  const t = new Date(Date.now() - age * DAY);
  utimesSync(join(dir, 'state.json'), t, t);
  return dir;
}

test('shouldRemoveCheckoutsFromOldFinishedRunsAndKeepWhatTheRecordReads', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-prune-'));
  const dir = run(root, 'old', 'shipped', 30);
  const done = prune(root, { days: 14 });
  assert.deepEqual(done.map((d) => d.run), ['old']);
  assert.equal(done[0].bytes, 1000);
  assert.equal(existsSync(join(dir, 'work')), false);
  assert.equal(existsSync(join(dir, 'out/verify/src')), false);
  for (const kept of ['state.json', 'host.git', 'out/verify/results/shots/ipad/a.png']) assert.ok(existsSync(join(dir, kept)), kept);
});

test('shouldLeaveRunsAloneThatAreRecentUnfinishedOrHeld', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-prune-'));
  const dirs = [run(root, 'recent', 'shipped', 1), run(root, 'preview', 'preview', 30), run(root, 'escalated', 'escalated', 30),
    run(root, 'held', 'shipped', 30, process.pid)];
  assert.deepEqual(prune(root, { days: 14 }), []);
  for (const d of dirs) assert.ok(existsSync(join(d, 'work')), d);
});

test('shouldOnlyReportWhenDry', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-prune-'));
  const dir = run(root, 'old', 'reverted', 30);
  assert.equal(prune(root, { days: 14, dry: true }).length, 1);
  assert.ok(existsSync(join(dir, 'work')));
});

import { ensureRoom } from '../src/adapters/prune.ts';

test('shouldPruneFinishedRunsWhenTheDiskIsLowAndStopWhenThatFreesEnough', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-prune-'));
  const dir = run(root, 'old', 'shipped', 30);
  assert.equal(ensureRoom(root, 20, { free: () => 50 }).length, 0);
  assert.ok(existsSync(join(dir, 'work')), 'enough room: nothing pruned');
  const disk = () => existsSync(join(dir, 'work')) ? 5 : 40; // freed once the checkout is gone
  assert.deepEqual(ensureRoom(root, 20, { free: disk }).map((p) => p.run), ['old']);
});

test('shouldRefuseWhenPruningDoesNotFreeEnough', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-prune-'));
  run(root, 'recent', 'shipped', 1);
  assert.throws(() => ensureRoom(root, 20, { free: () => 5 }), /only 5 GB free.*prune --days 1/);
});
