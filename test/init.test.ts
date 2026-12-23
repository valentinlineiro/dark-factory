import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init, problems, type InitDeps } from '../src/application/init.ts';

/** A checkout holding the two settings files, and a home that does not exist yet. */
function world(over: Partial<InitDeps> = {}) {
  const code = mkdtempSync(join(tmpdir(), 'df-code-')), home = join(mkdtempSync(join(tmpdir(), 'df-uhome-')), 'df');
  mkdirSync(join(code, 'settings'));
  writeFileSync(join(code, 'settings/tools.json'), '{"which":"login"}');
  writeFileSync(join(code, 'settings/tools.keys.json'), '{"which":"keys"}');
  const said: string[] = [], built: boolean[] = [], pulled: string[] = [], recorded: string[] = [];
  const deps: InitDeps = { node: '24.1.0', docker: () => '27.0', git: () => true, hasImage: () => false, imageVersion: () => undefined, pull: (ref) => { pulled.push(ref); },
    build: (fromHost) => { built.push(fromHost); }, layers: { added: () => [], labelled: () => '', record: () => { recorded.push('image'); }, build: () => { throw new Error('no tools were added'); } }, say: (m) => said.push(m), ...over };
  return { code, home, said, built, pulled, recorded, deps, run: (o: object = {}) => init(deps, { code, home, ...o }) };
}

test('shouldListEveryProblemWithTheMachineAndChangeNothingWhenThereIsOne', () => {
  const w = world({ node: '22.5.0', docker: () => { throw new Error('no daemon'); }, git: () => false });
  assert.equal(w.run().ok, false);
  assert.equal(w.said.length, 3);
  assert.match(w.said.join('\n'), /Node 24[\s\S]*Docker[\s\S]*git/);
  assert.equal(existsSync(w.home), false);
  assert.deepEqual(w.built, []);
  assert.deepEqual(problems(world().deps), []);
});

test('shouldMakeTheHomeWithKeySettingsAndBuildTheImageWhereTheCLIsAreInstalledInIt', () => {
  const w = world();
  assert.equal(w.run().ok, true);
  assert.equal(readFileSync(join(w.home, 'settings/tools.json'), 'utf8'), '{"which":"keys"}');
  assert.ok(existsSync(join(w.home, 'projects')));
  assert.deepEqual(w.built, [false]);
  assert.match(w.said.join('\n'), /ANTHROPIC_API_KEY[\s\S]*doctor/);
});

test('shouldUseTheLoginSettingsAndTheHostsCLIsWhenAskedForLogin', () => {
  const w = world();
  w.run({ login: true });
  assert.equal(readFileSync(join(w.home, 'settings/tools.json'), 'utf8'), '{"which":"login"}');
  assert.deepEqual(w.built, [true]);
  assert.match(w.said.join('\n'), /cli\.ts login claude/);
});

test('shouldKeepSettingsAndSkipABuiltImageWhenRunAgainUnlessToldToRebuild', () => {
  const w = world({ hasImage: () => true });
  w.run();
  writeFileSync(join(w.home, 'settings/tools.json'), '{"mine":true}');
  w.said.length = 0;
  w.run();
  assert.equal(readFileSync(join(w.home, 'settings/tools.json'), 'utf8'), '{"mine":true}');
  assert.deepEqual(w.built, []);
  assert.match(w.said.join('\n'), /Kept your settings[\s\S]*already built/);
  w.run({ rebuild: true });
  assert.deepEqual(w.built, [false]);
});

const release = { version: 'v1.2.0', image: 'ghcr.io/o/dark-factory@sha256:abc' };

test('shouldPullTheReleasesImageInsteadOfBuildingWhenTheCheckoutIsARelease', () => {
  const w = world();
  assert.equal(w.run({ release }).ok, true);
  assert.deepEqual(w.pulled, [release.image]);
  assert.deepEqual(w.built, []);
});

test('shouldNotPullAgainWhenTheLocalImageIsThisReleaseUnlessRebuildIsAsked', () => {
  const w = world({ imageVersion: () => 'v1.2.0' });
  w.run({ release });
  assert.deepEqual(w.pulled, []);
  w.run({ release, rebuild: true });
  assert.deepEqual(w.pulled, [release.image]);
});

test('shouldPullWhenTheLocalImageIsFromAnOlderRelease', () => {
  const w = world({ imageVersion: () => 'v1.1.0' });
  w.run({ release });
  assert.deepEqual(w.pulled, [release.image]);
});

const loginTemplate = JSON.stringify({ roles: { definer: [{ tool: 'claude' }, { tool: 'agy' }], builder: [{ tool: 'agy' }, { tool: 'opencode' }, { tool: 'agy' }] }, egress: ['api.anthropic.com'] });

test('shouldWriteTheLoginSettingsWithoutAgyWhenTheImageIsAReleasesBecauseItHasNoAgy', () => {
  const w = world();
  writeFileSync(join(w.code, 'settings/tools.json'), loginTemplate);
  w.run({ login: true, release });
  const written = JSON.parse(readFileSync(join(w.home, 'settings/tools.json'), 'utf8'));
  assert.deepEqual(written.roles, { definer: [{ tool: 'claude' }], builder: [{ tool: 'opencode' }] });
  assert.deepEqual(written.egress, ['api.anthropic.com']);
  assert.match(w.said.join('\n'), /without agy[\s\S]*login claude\s+\(and opencode,/);
});

test('shouldKeepAgyInTheLoginSettingsWhenTheImageIsBuiltFromThisMachinesCLIs', () => {
  const w = world();
  writeFileSync(join(w.code, 'settings/tools.json'), loginTemplate);
  w.run({ login: true });
  assert.equal(readFileSync(join(w.home, 'settings/tools.json'), 'utf8'), loginTemplate);
  assert.match(w.said.join('\n'), /\(and agy, opencode,/);
});

test('shouldLayerTheAddedToolsOnTheReleaseImageAndKeepAgyInTheSettingsWhenAgyWasAdded', () => {
  const built: string[] = [];
  const w = world({ layers: { added: () => [{ name: 'agy', digest: 'd1' }], labelled: () => '', record: () => {}, build: (base, names) => { built.push(`${base} ${names}`); } } });
  writeFileSync(join(w.code, 'settings/tools.json'), loginTemplate);
  w.run({ login: true, release });
  assert.deepEqual(built, [`${release.image} agy`]);
  assert.equal(readFileSync(join(w.home, 'settings/tools.json'), 'utf8'), loginTemplate);
});

test('shouldRecordWhatTheImageHoldsOnceWhetherItIsBuiltHereOrAReleaseOne', () => {
  const local = world();
  local.run();
  assert.deepEqual(local.recorded, ['image']);
  const release = world({ imageVersion: () => 'v0.1.1' });
  release.run({ release: { version: 'v0.1.1', image: 'ghcr.io/o/df@sha256:abc' } });
  assert.deepEqual(release.recorded, ['image']); // by layer(), not twice
  const broken = world({ node: '20.0.0' });
  broken.run();
  assert.deepEqual(broken.recorded, []);
});

test('shouldNameTheFactoryCommandInNextStepsWhenAReleaseIsInstalledAndTheCheckoutScriptOtherwise', () => {
  const installed = world();
  writeFileSync(join(installed.code, 'settings/tools.json'), loginTemplate);
  installed.run({ login: true, release });
  const said = installed.said.join('\n');
  assert.match(said, /\n {2}factory login claude[\s\S]*\n {2}factory doctor\n {2}factory ui/);
  assert.doesNotMatch(said, /cli\.ts/);
  const checkout = world();
  checkout.run({ login: true });
  assert.match(checkout.said.join('\n'), /src\/cli\.ts login claude/);
});
