import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upgrade, type UpgradeDeps } from '../src/application/upgrade.ts';

const NEXT = { version: 'v0.2.0', tarball: 'https://example/next.tgz', sha256: 'good' };

function world(over: Partial<{ live: string | null; installed: string[]; busy: string[]; sha: string; prepared: boolean; shadow: string | null }> = {}) {
  const state = { live: over.live === undefined ? 'v0.1.0' : over.live, installed: [...(over.installed ?? ['v0.1.0'])] };
  const log: string[] = [];
  const deps: UpgradeDeps = {
    live: () => state.live, available: async () => NEXT, installed: (v) => state.installed.includes(v), dir: (v) => `/r/${v}`,
    busy: () => over.busy ?? [], download: async (u) => { log.push(`download ${u}`); return new Uint8Array(); }, sha256: () => over.sha ?? 'good',
    unpack: (_b, v) => { log.push(`unpack ${v}`); state.installed.push(v); },
    discard: (v) => { log.push(`discard ${v}`); state.installed = state.installed.filter((i) => i !== v); },
    prepare: (d) => { log.push(`prepare ${d}`); return over.prepared ?? true; },
    restore: () => { log.push('restore'); },
    link: (v) => { log.push(`link ${v}`); state.live = v; },
    prune: (keep) => { log.push(`prune ${keep.join(',')}`); return ['v0.0.9']; },
    shadow: () => over.shadow ?? null, say: (m) => log.push(`say ${m}`),
  };
  return { deps, log, state };
}
const did = (log: string[]) => log.filter((l) => !l.startsWith('say'));

test('shouldDownloadCheckPrepareSwitchAndKeepOnlyTheNewAndThePreviousRelease', async () => {
  const w = world();
  assert.deepEqual(await upgrade(w.deps), { ok: true });
  assert.deepEqual(did(w.log), ['download https://example/next.tgz', 'unpack v0.2.0', 'prepare /r/v0.2.0', 'link v0.2.0', 'prune v0.2.0,v0.1.0']);
  assert.equal(w.state.live, 'v0.2.0');
});

test('shouldDoNothingWhenTheLatestReleaseIsTheOneInUse', async () => {
  const w = world({ live: 'v0.2.0' });
  assert.deepEqual(await upgrade(w.deps), { ok: true });
  assert.deepEqual(did(w.log), []);
});

test('shouldInstallNothingWhenTheDownloadIsNotWhatTheReleasePublished', async () => {
  const w = world({ sha: 'bad' });
  assert.deepEqual(await upgrade(w.deps), { ok: false });
  assert.deepEqual(did(w.log), ['download https://example/next.tgz']);
  assert.equal(w.state.live, 'v0.1.0');
});

test('shouldRefuseWhileARunIsBeingWorkedOn', async () => {
  const w = world({ busy: ['20261223-x'] });
  assert.deepEqual(await upgrade(w.deps), { ok: false });
  assert.deepEqual(did(w.log), []);
  assert.match(w.log.join('\n'), /run 20261223-x is being worked on/);
});

test('shouldStayOnTheRunningReleaseAndPutItsImageBackWhenTheNewOneFailsItsChecks', async () => {
  const w = world({ prepared: false });
  assert.deepEqual(await upgrade(w.deps), { ok: false });
  assert.deepEqual(did(w.log), ['download https://example/next.tgz', 'unpack v0.2.0', 'prepare /r/v0.2.0', 'restore', 'discard v0.2.0']);
  assert.equal(w.state.live, 'v0.1.0');
});

test('shouldNotDiscardAReleaseThatWasAlreadyInstalledBeforeThisRun', async () => {
  const w = world({ installed: ['v0.1.0', 'v0.2.0'], prepared: false });
  await upgrade(w.deps);
  assert.deepEqual(did(w.log), ['prepare /r/v0.2.0', 'restore']);
});

test('shouldInstallTheFirstReleaseWithoutAnythingToGoBackTo', async () => {
  const w = world({ live: null, installed: [], prepared: false });
  await upgrade(w.deps);
  assert.ok(!w.log.includes('restore'));
  assert.match(w.log.join('\n'), /did not pass its own checks \(above\): nothing was switched/);
});

test('shouldSayWhenAnotherFactoryOnThePathWouldKeepRunningTheOldRelease', async () => {
  const w = world({ shadow: '/usr/local/bin/factory' });
  await upgrade(w.deps);
  assert.match(w.log.join('\n'), /\/usr\/local\/bin\/factory, not this one/);
});
