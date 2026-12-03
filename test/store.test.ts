import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveState, loadState, log, readOutput, hashTree, runDir, readRuns, UnsafePath } from '../src/adapters/store.ts';
import { newRun } from '../src/domain/run.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'df-'));
const state = newRun('r1', 'goal', '/repo', 'abc', { builds: 3, agentRuns: 12, hours: 4 });

test('shouldKeepTheOldStateWhenAWriteIsInterrupted', () => {
  const dir = tmp();
  saveState(dir, state);
  writeFileSync(join(dir, 'state.json.tmp'), '{"half');
  assert.deepEqual(loadState(dir), state);
  saveState(dir, { ...state, builds: 1 });
  assert.equal(loadState(dir).builds, 1);
});

test('shouldAppendOneTimestampedLinePerEntry', () => {
  const dir = tmp();
  log(dir, { kind: 'a' });
  log(dir, { kind: 'b', n: 2 });
  const lines = readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.kind), ['a', 'b']);
  assert.ok(lines[0].at);
});

test('shouldRefuseToReadWhenTheOutputIsASymlink', () => {
  const dir = tmp(), secret = join(tmp(), 'secret');
  writeFileSync(secret, 'key');
  symlinkSync(secret, join(dir, 'result.json'));
  mkdirSync(join(dir, 'real'));
  symlinkSync(join(secret, '..'), join(dir, 'real', 'link'));
  assert.throws(() => readOutput(dir, 'result.json'), UnsafePath);
  assert.throws(() => readOutput(dir, 'real/link/secret'), UnsafePath);
  assert.throws(() => hashTree(dir), UnsafePath);
});

test('shouldRefuseToReadWhenThePathEscapesTheFolder', () => {
  assert.throws(() => readOutput(tmp(), '../x'), UnsafePath);
  assert.throws(() => readOutput(tmp(), '/etc/passwd'), UnsafePath);
  assert.throws(() => runDir('/root', '../x'), UnsafePath);
});

test('shouldHashEveryFileByItsRelativePath', () => {
  const dir = tmp();
  mkdirSync(join(dir, 'tests'));
  writeFileSync(join(dir, 'done.md'), 'a');
  writeFileSync(join(dir, 'tests', 'x.ts'), 'a');
  const h = hashTree(dir);
  assert.deepEqual(Object.keys(h).sort(), ['done.md', 'tests/x.ts']);
  assert.equal(h['done.md'], h['tests/x.ts']);
});

test('shouldListOnlyReadableRunsWhenFoldersAreIncomplete', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-runs-'));
  assert.deepEqual(readRuns(root), []);
  mkdirSync(join(root, 'runs/half'), { recursive: true });
  saveState(join(root, 'runs/whole'), newRun('whole', 'g', '/r', 'abc', { builds: 3, agentRuns: 12, hours: 4 }));
  writeFileSync(join(root, 'runs/whole/log.jsonl'), '{"kind":"manual"}\n{"kind":"ev');
  writeFileSync(join(root, 'runs/whole/shipped-by-hand'), 'abc');
  const [only, ...rest] = readRuns(root);
  assert.equal(rest.length, 0);
  assert.deepEqual([only!.state.id, only!.entries, only!.handShipped], ['whole', [{ kind: 'manual' }], true]);
});
