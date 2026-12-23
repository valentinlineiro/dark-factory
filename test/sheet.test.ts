import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rows, setAside, sheet } from '../src/application/sheet.ts';
import { takeLock } from '../src/adapters/lock.ts';
import { fakeRun, root, write } from './support/runs.ts';

test('shouldListWaitingRunsOldestFirstWhenSeveralWait', () => {
  const base = root();
  fakeRun(base, 'newer', {}, '2026-12-02T00:00:00.000Z');
  fakeRun(base, 'older', {}, '2026-12-01T00:00:00.000Z');
  assert.deepEqual(rows(base).map((r) => [r.id, r.need, r.project]),
    [['older', 'approval', 'piano-coach'], ['newer', 'approval', 'piano-coach']]);
});

test('shouldListARunWithTheReasonWhenItsStateCannotBeRead', () => {
  const base = root();
  fakeRun(base, 'good');
  write(join(base, 'runs/bad'), 'state.json', '{"id":');
  mkdirSync(join(base, 'runs/empty'));
  const found = rows(base);
  assert.equal(found.length, 3);
  for (const id of ['bad', 'empty']) {
    const row = found.find((r) => r.id === id)!;
    assert.equal(row.need, null);
    assert.ok(row.error, id);
  }
});

test('shouldShowABusyRunAsStartingWhenItHasALockAndNoState', () => {
  const base = root();
  mkdirSync(join(base, 'runs/starting'));
  takeLock(join(base, 'runs/starting'));
  const [row] = rows(base);
  assert.deepEqual([row.busy, row.need, row.error], [true, null, undefined]);
});

test('shouldGiveEveryCriterionANullStatusWhenNothingWasChecked', () => {
  const base = root();
  fakeRun(base, 'r1');
  const s = sheet(base, 'r1');
  assert.deepEqual(s.criteria, [{ id: 1, kind: 'test', text: 'keys light', status: null, evidence: null }]);
  assert.deepEqual([s.done, s.sketch, s.branch, s.attack, s.diff, s.output, s.failed],
    ['it works', 'a sketch', 'main', null, null, null, null]);
});

test('shouldGiveTheResultsTheAttackAndTheOutputWhenTheRunRecordedThem', () => {
  const base = root();
  const dir = fakeRun(base, 'r1', { results: [{ id: 1, status: 'fail', evidence: 'no light' }] });
  write(dir, 'frozen/done.md', 'locked');
  write(dir, 'frozen/sketch.md', 'locked sketch');
  write(dir, 'frozen/criteria.json', '[{"id":1,"kind":"test","text":"locked criterion","testTitle":"keys"}]');
  appendFileSync(join(dir, 'log.jsonl'), JSON.stringify({ at: '2026-12-01T11:00:00.000Z', kind: 'event',
    event: { type: 'attacked', notes: 'one failed', protected: ['a.ts'], confidence: 40 } }) + '\n');
  write(dir, 'progress.log', '10:00  building\n10:05  verifying\n');
  write(dir, 'console.log', 'x'.repeat(5000) + 'END');
  write(dir, 'action.json', '{"action":"ship","code":1}');
  const s = sheet(base, 'r1');
  assert.equal(s.done, 'locked');
  assert.deepEqual(s.criteria[0], { id: 1, kind: 'test', text: 'locked criterion', status: 'fail', evidence: 'no light' });
  assert.deepEqual(s.attack, { notes: 'one failed', protected: ['a.ts'], confidence: 40 });
  assert.deepEqual([s.progress, s.since, s.failed], ['10:05  verifying', '2026-12-01T11:00:00.000Z', 'ship']);
  assert.ok(s.output!.length === 4000 && s.output!.endsWith('END'));
  assert.equal(s.log, '10:00  building\n10:05  verifying');
});

test('shouldKeepOnlyTheLastFortyProgressLinesInTheSheet', () => {
  const base = root();
  const dir = fakeRun(base, 'r1');
  write(dir, 'progress.log', Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n') + '\n');
  const lines = sheet(base, 'r1').log!.split('\n');
  assert.deepEqual([lines.length, lines[0], lines.at(-1)], [40, 'line 60', 'line 99']);
  const quiet = root();
  fakeRun(quiet, 'r1');
  assert.equal(sheet(quiet, 'r1').log, null); // nothing printed yet
});

test('shouldChangeTheVersionWhenTheStateOrDoneChanges', () => {
  const base = root();
  const dir = fakeRun(base, 'r1');
  const first = sheet(base, 'r1').version;
  assert.equal(sheet(base, 'r1').version, first);
  writeFileSync(join(dir, 'done/done.md'), 'it works differently');
  const second = sheet(base, 'r1').version;
  assert.notEqual(second, first);
  fakeRun(base, 'r1', { phase: 'building' });
  assert.notEqual(sheet(base, 'r1').version, second);
});

test('shouldLeaveOutLinksAndOtherFilesWhenListingScreenshots', () => {
  const base = root();
  const dir = fakeRun(base, 'r1');
  const shots = join(dir, 'out/verify/results/shots/ipad');
  write(shots, 'a.png', 'png');
  write(shots, 'notes.txt', 'text');
  symlinkSync('/etc/hostname', join(shots, 'link.png'));
  symlinkSync(shots, join(dir, 'out/verify/results/shots/phone'));
  assert.deepEqual(sheet(base, 'r1').shots, [{ viewport: 'ipad', name: 'a.png' }]);
});

test('shouldLeaveOutARunFileWhenItIsALink', () => {
  const base = root();
  const dir = fakeRun(base, 'r1');
  symlinkSync('/etc/hostname', join(dir, 'rehearsal.md'));
  assert.equal(sheet(base, 'r1').rehearsal, null);
});

test('shouldHideAndRestoreARunWhenSetAside', () => {
  const base = root();
  const dir = fakeRun(base, 'r1');
  const before = readFileSync(join(dir, 'state.json'), 'utf8');
  setAside(base, 'r1', true);
  assert.equal(rows(base)[0].aside, true);
  setAside(base, 'r1', false);
  assert.equal(rows(base)[0].aside, false);
  assert.equal(existsSync(join(dir, 'aside')), false);
  assert.equal(readFileSync(join(dir, 'state.json'), 'utf8'), before);
});

test('shouldStillListEveryRunWhenALogLineIsNotAnEntry', () => {
  const base = root();
  fakeRun(base, 'good');
  const dir = fakeRun(base, 'odd');
  appendFileSync(join(dir, 'log.jsonl'), 'null\n["at"]\n"x"\n{"at":5}\n');
  assert.equal(rows(base).length, 2);
  assert.equal(rows(base).find((r) => r.id === 'odd')!.since, '');
  assert.equal(sheet(base, 'odd').attack, null);
});

test('shouldSayWhetherARunCanBeStopped', () => {
  const base = root();
  const can = (id: string, over: Parameters<typeof fakeRun>[2]) => { fakeRun(base, id, over); return sheet(base, id).stoppable; };
  assert.deepEqual([can('a', { phase: 'building' }), can('b', { phase: 'building', pushed: 'abc' }),
    can('c', { phase: 'preview' }), can('d', { phase: 'stopped' })], [true, false, false, false]);
});

test('shouldNotShowAKilledCommandAsAFailureWhenStopped', () => {
  const base = root();
  const dir = fakeRun(base, 'r1', { phase: 'stopped' });
  const failed = (action: string) => { write(dir, 'action.json', JSON.stringify({ action, code: 1 })); return sheet(base, 'r1').failed; };
  assert.deepEqual([failed('answer'), failed('stop')], [null, 'stop']);
});
