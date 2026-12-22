import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addTool, layer, removeTool, tagOf, type Added, type ToolDeps } from '../src/application/local-tools.ts';
import { added, drop, isElf, store } from '../src/adapters/local-tools.ts';

const BASE = 'ghcr.io/o/dark-factory@sha256:abc';

function world(tools: Added[] = [], label = '') {
  const log: string[] = [], state = { tools, label };
  const deps: ToolDeps = {
    allowed: ['agy'], isExecutable: (f) => f.endsWith('.elf'),
    store: (n, f) => { log.push(`store ${n} ${f}`); state.tools = [...state.tools.filter((t) => t.name !== n), { name: n, digest: 'new' }]; },
    drop: (n) => { const had = state.tools.some((t) => t.name === n); state.tools = state.tools.filter((t) => t.name !== n); return had; },
    added: () => state.tools, labelled: () => state.label,
    build: (base, names, tag) => { log.push(`build ${base} ${names.join(',')}`); state.label = tag; },
    pull: (ref) => { log.push(`pull ${ref}`); state.label = ''; }, say: (m) => log.push(`say ${m}`),
  };
  return { deps, log, state };
}

test('shouldLayerTheAddedToolOnTheReleaseImageByDigestWhenTheImageDoesNotHaveItYet', () => {
  const w = world([{ name: 'agy', digest: 'd1' }]);
  layer(w.deps, BASE);
  assert.deepEqual(w.log.filter((l) => l.startsWith('build')), [`build ${BASE} agy`]);
});

test('shouldDoNothingWhenTheImageAlreadyCarriesExactlyTheseBinaries', () => {
  const w = world([{ name: 'agy', digest: 'd1' }], tagOf([{ name: 'agy', digest: 'd1' }]));
  layer(w.deps, BASE);
  assert.deepEqual(w.log, []);
});

test('shouldLayerAgainWhenTheBinaryChanged', () => {
  const w = world([{ name: 'agy', digest: 'd2' }], tagOf([{ name: 'agy', digest: 'd1' }]));
  layer(w.deps, BASE);
  assert.equal(w.log.filter((l) => l.startsWith('build')).length, 1);
});

test('shouldGoBackToThePlainReleaseWhenNothingIsAddedAnymoreButTheImageHasALayer', () => {
  const w = world([], 'abc123');
  layer(w.deps, BASE);
  assert.deepEqual(w.log.filter((l) => !l.startsWith('say')), [`pull ${BASE}`]);
  layer(w.deps, BASE);
  assert.equal(w.log.filter((l) => l.startsWith('pull')).length, 1);
});

test('shouldStoreThenLayerThenTellWhatIsNextWhenAddingAnExecutable', () => {
  const w = world();
  addTool(w.deps, BASE, 'agy', '/x/agy.elf');
  assert.deepEqual(w.log.map((l) => l.split(' ')[0]), ['store', 'say', 'build', 'say']);
  assert.match(w.log.at(-1)!, /factory login agy/);
});

test('shouldRefuseAnUnknownToolANonExecutableAndAnInstallWithoutARelease', () => {
  const w = world();
  assert.throws(() => addTool(w.deps, BASE, 'claude', '/x/a.elf'), /no such tool to add: claude \(agy\)/);
  assert.throws(() => addTool(w.deps, BASE, 'agy', '/x/script.sh'), /not a Linux executable/);
  assert.throws(() => addTool(w.deps, undefined, 'agy', '/x/agy.elf'), /release install/);
  assert.deepEqual(w.log, []);
});

test('shouldRemoveTheToolAndRestoreThePlainImageThenRefuseToRemoveWhatWasNotAdded', () => {
  const t = [{ name: 'agy', digest: 'd1' }];
  const w = world(t, tagOf(t));
  removeTool(w.deps, BASE, 'agy');
  assert.ok(w.log.includes(`pull ${BASE}`));
  assert.throws(() => removeTool(w.deps, BASE, 'agy'), /agy was not added/);
});

test('shouldKeepTheBinaryPrivateToTheHomeAndHashItsContentsWhenStoringIt', () => {
  const home = mkdtempSync(join(tmpdir(), 'df-tools-')), file = join(home, 'src-agy');
  const fd = openSync(file, 'w'); writeSync(fd, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3])); closeSync(fd);
  writeFileSync(join(home, 'script'), '#!/bin/sh\n');
  assert.equal(isElf(file), true);
  assert.equal(isElf(join(home, 'script')), false);
  store(home, 'agy', file);
  const [one] = added(home);
  assert.equal(one!.name, 'agy');
  assert.equal(one!.digest.length, 64);
  assert.equal(drop(home, 'agy'), true);
  assert.deepEqual(added(home), []);
});
