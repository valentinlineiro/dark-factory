import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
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
    pull: (ref) => { log.push(`pull ${ref}`); state.label = ''; }, record: () => { log.push('record'); }, say: (m) => log.push(`say ${m}`),
  };
  return { deps, log, state };
}

test('shouldLayerTheAddedToolOnTheReleaseImageByDigestWhenTheImageDoesNotHaveItYet', () => {
  const w = world([{ name: 'agy', digest: 'd1' }]);
  layer(w.deps, BASE);
  assert.deepEqual(w.log.filter((l) => l.startsWith('build')), [`build ${BASE} agy`]);
});

test('shouldBuildNothingButStillRecordWhenTheImageAlreadyCarriesExactlyTheseBinaries', () => {
  const w = world([{ name: 'agy', digest: 'd1' }], tagOf([{ name: 'agy', digest: 'd1' }]));
  layer(w.deps, BASE);
  assert.deepEqual(w.log, ['record']);
});

test('shouldLayerAgainWhenTheBinaryChanged', () => {
  const w = world([{ name: 'agy', digest: 'd2' }], tagOf([{ name: 'agy', digest: 'd1' }]));
  layer(w.deps, BASE);
  assert.equal(w.log.filter((l) => l.startsWith('build')).length, 1);
});

test('shouldGoBackToThePlainReleaseWhenNothingIsAddedAnymoreButTheImageHasALayer', () => {
  const w = world([], 'abc123');
  layer(w.deps, BASE);
  assert.deepEqual(w.log.filter((l) => !l.startsWith('say')), [`pull ${BASE}`, 'record']);
  layer(w.deps, BASE);
  assert.equal(w.log.filter((l) => l.startsWith('pull')).length, 1);
});

test('shouldStoreThenLayerThenTellWhatIsNextWhenAddingAnExecutable', () => {
  const w = world();
  addTool(w.deps, BASE, 'agy', '/x/agy.elf');
  assert.deepEqual(w.log.map((l) => l.split(' ')[0]), ['store', 'say', 'build', 'record', 'say']); // recorded once the image is final, before it says what is next
  assert.match(w.log.at(-1)!, /factory login agy/);
});

test('shouldRefuseAnUnknownToolANonExecutableAndAnInstallWithoutARelease', () => {
  const w = world();
  assert.throws(() => addTool(w.deps, BASE, 'claude', '/x/a.elf'), /no such tool to add: claude \(agy\)/);
  assert.throws(() => addTool(w.deps, BASE, 'agy', '/x/script.sh'), /not an x86-64 Linux executable/);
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
  const elf = (machine: number) => { const b = Buffer.alloc(24); b.set([0x7f, 0x45, 0x4c, 0x46, 2], 0); b.writeUInt16LE(machine, 18); return b; };
  const fd = openSync(file, 'w'); writeSync(fd, elf(0x3e)); closeSync(fd);
  writeFileSync(join(home, 'arm'), elf(0xb7));
  writeFileSync(join(home, 'script'), '#!/bin/sh\n');
  assert.equal(isElf(file), true);
  assert.equal(isElf(join(home, 'script')), false);
  assert.equal(isElf(join(home, 'arm')), false);
  store(home, 'agy', file);
  const [one] = added(home);
  assert.equal(one!.name, 'agy');
  assert.equal(one!.digest.length, 64);
  assert.equal(drop(home, 'agy'), true);
  assert.deepEqual(added(home), []);
});

test('shouldNotHashAToolAgainWhileItsSizeAndTimeAreUnchangedAndHashItAgainWhenTheyChange', () => {
  const home = mkdtempSync(join(tmpdir(), 'df-tools-')), file = join(home, 'tools/agy');
  mkdirSync(join(home, 'tools'));
  writeFileSync(file, 'one');
  const first = added(home)[0]!.digest;
  const cache = join(home, 'records/tool-digests.json'), seen = JSON.parse(readFileSync(cache, 'utf8'));
  seen.agy.digest = 'from-the-cache';
  writeFileSync(cache, JSON.stringify(seen));
  assert.equal(added(home)[0]!.digest, 'from-the-cache'); // nothing was read: the file is as it was
  writeFileSync(file, 'two!');
  assert.notEqual(added(home)[0]!.digest, 'from-the-cache');
  assert.notEqual(added(home)[0]!.digest, first);
});
