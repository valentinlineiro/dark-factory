import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, cpSync, mkdirSync, readFileSync } from 'node:fs';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { endHolder, holder, takeLock, RunBusy } from '../src/adapters/lock.ts';
import { standIn } from './support/factory.ts';

const run = () => mkdtempSync(join(tmpdir(), 'df-lock-'));
const gone = () => spawnSync(process.execPath, ['-e', '']).pid!; // exited: nothing holds this pid now

test('shouldRefuseASecondHolderWhenTheFirstIsAlive', () => {
  const dir = run();
  takeLock(dir);
  assert.equal(holder(dir), process.pid);
  assert.throws(() => takeLock(dir), (e) => e instanceof RunBusy && e.message.includes(String(process.pid)));
});

test('shouldTakeOverWhenTheHoldersProcessIsGone', () => {
  const dir = run();
  writeFileSync(join(dir, 'lock'), String(gone()));
  assert.equal(holder(dir), null);
  takeLock(dir);
  assert.equal(holder(dir), process.pid);
});

test('shouldFreeTheRunWhenReleased', () => {
  const dir = run();
  takeLock(dir)();
  assert.equal(existsSync(join(dir, 'lock')), false);
  assert.equal(holder(dir), null);
});

// The command line works on the runs next to its own sources, so give it a copy of them.
function copy() {
  const root = mkdtempSync(join(tmpdir(), 'df-cli-'));
  const real = new URL('..', import.meta.url).pathname;
  for (const part of ['src', 'settings', 'package.json']) cpSync(join(real, part), join(root, part), { recursive: true });
  const dir = join(root, 'runs/r1');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ id: 'r1', phase: 'preview', threshold: null }));
  const cli = (...args: string[]) => spawnSync(process.execPath, [join(root, 'src/cli.ts'), ...args], { encoding: 'utf8' });
  return { dir, cli };
}

test('shouldRefuseACommandWhenAnotherProcessHoldsTheRun', () => {
  const { dir, cli } = copy();
  writeFileSync(join(dir, 'lock'), String(process.pid));
  const r = cli('verdict', 'r1', 'yes');
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`busy.*${process.pid}`));
  assert.equal(existsSync(join(dir, 'log.jsonl')), false);
});

test('shouldFreeTheRunWhenACommandEnds', () => {
  const { dir, cli } = copy();
  assert.equal(cli('verdict', 'r1', 'yes').status, 0);
  assert.equal(existsSync(join(dir, 'lock')), false);
  assert.match(readFileSync(join(dir, 'log.jsonl'), 'utf8'), /verdict/);
});

test('shouldEndTheHolderWhenItIsTheFactory', async () => {
  const dir = run(), f = await standIn(dir);
  await endHolder(dir, f.cli);
  assert.deepEqual([await f.ended, existsSync(join(dir, 'lock'))], ['SIGTERM', false]);
});

test('shouldEndTheHolderWhenItIgnoresTheFirstSignal', async () => {
  const dir = run(), f = await standIn(dir, { stubborn: true });
  await endHolder(dir, f.cli, 200);
  assert.equal(await f.ended, 'SIGKILL');
});

test('shouldLeaveAProcessAloneWhenItIsNotTheFactory', async () => {
  for (const over of [{ other: true }, { command: 'ui' }]) {
    const dir = run(), f = await standIn(dir, over);
    await endHolder(dir, f.cli);
    assert.deepEqual([f.alive(), existsSync(join(dir, 'lock'))], [true, false], JSON.stringify(over));
    f.child.kill('SIGKILL');
  }
});

test('shouldEndTheHolderWhenOptionsComeBeforeTheCommand', async () => {
  const dir = run(), f = await standIn(dir, { flagsFirst: true });
  await endHolder(dir, f.cli);
  assert.equal(await f.ended, 'SIGTERM');
});

test('shouldLeaveAFactoryAloneWhenItWorksOnAnotherRun', async () => {
  const dir = run(), f = await standIn(dir, { workingOn: 'some-other-run' });
  await endHolder(dir, f.cli);
  assert.deepEqual([f.alive(), existsSync(join(dir, 'lock'))], [true, false]);
  f.child.kill('SIGKILL');
});

test('shouldFreeTheRunWhenTheNumberBelongsToAProcessItMayNotLookAt', async () => {
  const dir = run();
  writeFileSync(join(dir, 'lock'), '1'); // the system's first process: never the factory
  await endHolder(dir, join(dir, 'cli.ts'));
  assert.equal(existsSync(join(dir, 'lock')), false);
});

test('shouldTreatALockAsDeadWhenItsNumberNowBelongsToAnotherProcess', () => {
  const dir = run();
  writeFileSync(join(dir, 'lock'), `${process.pid}:1`); // this pid, but started at another time: a reused number
  assert.equal(holder(dir), null);
  takeLock(dir);
  assert.equal(holder(dir), process.pid);
});

test('shouldLetOnlyOneOfSeveralTakersWinADeadLock', async () => {
  const dir = run();
  writeFileSync(join(dir, 'lock'), String(gone()));
  const script = `import { takeLock } from ${JSON.stringify(new URL('../src/adapters/lock.ts', import.meta.url).href)};
    try { takeLock(process.argv[1]); await new Promise((r) => setTimeout(r, 400)); console.log('won'); } catch { console.log('busy'); }`;
  const runs = Array.from({ length: 6 }, () => new Promise<string>((done) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', script, dir]);
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('close', () => done(out.trim()));
  }));
  const results = await Promise.all(runs);
  assert.equal(results.filter((r) => r === 'won').length, 1, results.join());
});
