import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { available, busy, latestVersion, dirOf, installed, link, live, prune, sha256, shadow, unpack } from '../src/adapters/releases.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'df-rel-'));
function tarball(version: string, says = version): Uint8Array {
  const root = tmp(), dir = join(root, `dark-factory-${version}`);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'release.json'), JSON.stringify({ version: says, image: 'x@sha256:a', repo: 'o/r' }));
  writeFileSync(join(dir, 'src/cli.js'), '#!/usr/bin/env node\n');
  chmodSync(join(dir, 'src/cli.js'), 0o755);
  execFileSync('tar', ['-czf', join(root, 't.tgz'), '-C', root, `dark-factory-${version}`]);
  return readFileSync(join(root, 't.tgz'));
}
const answer = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => body, text: async () => String(body) }) as unknown as Response;
const published = (version: string, repo = 'o/r') => ({ tag_name: version, assets: ['', '.sha256'].map((s) => ({ name: `dark-factory-${version}.tar.gz${s}`, browser_download_url: `https://github.com/${repo}/releases/download/${version}/dark-factory-${version}.tar.gz${s}` })) });

test('shouldUnpackAReleaseWholeAndLinkItAsCurrentAndAsTheFactoryCommand', () => {
  const home = tmp(), bin = join(tmp(), 'bin/factory');
  unpack(home, tarball('v0.2.0'), 'v0.2.0');
  assert.ok(installed(home, 'v0.2.0'));
  assert.equal(live(home), null);
  link(home, 'v0.2.0', bin);
  assert.equal(live(home), 'v0.2.0');
  assert.equal(readlinkSync(bin), join(home, 'current/src/cli.js'));
  assert.equal(shadow(home, join(bin, '..')), null);
  link(home, 'v0.2.0', bin); // again: nothing breaks
});

test('shouldRefuseATarballThatIsNotTheVersionAskedFor', () => {
  const home = tmp();
  assert.throws(() => unpack(home, tarball('v0.2.0', 'v0.1.0'), 'v0.2.0'), /says it is v0.1.0/);
  assert.equal(existsSync(dirOf(home, 'v0.2.0')), false);
  assert.throws(() => unpack(home, tarball('v0.2.0'), '../../etc'), /not a version/);
});

test('shouldNotReplaceAFileThatIsNotALinkAndShowAnotherFactoryEarlierOnThePath', () => {
  const home = tmp(), bin = join(tmp(), 'factory'), other = tmp();
  writeFileSync(bin, 'mine');
  unpack(home, tarball('v0.2.0'), 'v0.2.0');
  assert.throws(() => link(home, 'v0.2.0', bin), /is a file, not a link/);
  writeFileSync(join(other, 'factory'), '#!/bin/sh\n'); chmodSync(join(other, 'factory'), 0o755);
  assert.equal(shadow(home, other), join(other, 'factory'));
});

test('shouldKeepOnlyTheReleasesToKeepAndClearWhatAnInterruptedUnpackLeft', () => {
  const home = tmp();
  for (const v of ['v0.1.0', 'v0.2.0', 'v0.3.0']) unpack(home, tarball(v), v);
  mkdirSync(join(home, 'releases/.unpack-zzz'));
  assert.deepEqual(prune(home, ['v0.3.0', 'v0.2.0']), ['v0.1.0']);
  assert.equal(existsSync(join(home, 'releases/.unpack-zzz')), false);
  assert.ok(installed(home, 'v0.2.0') && installed(home, 'v0.3.0'));
});

test('shouldReadTheLatestReleaseAndItsPublishedSha', async () => {
  const sha = 'a'.repeat(64);
  const get = (async (url: string) => (url.endsWith('/latest') ? answer(published('v0.2.0')) : answer(`${sha}  dark-factory-v0.2.0.tar.gz\n`))) as unknown as typeof fetch;
  assert.deepEqual(await available('o/r', get), { version: 'v0.2.0', tarball: 'https://github.com/o/r/releases/download/v0.2.0/dark-factory-v0.2.0.tar.gz', sha256: sha });
});

test('shouldRefuseALatestReleaseWhoseVersionOrDownloadsAreNotTheRepositorys', async () => {
  const on = (body: unknown) => (async () => answer(body)) as unknown as typeof fetch;
  await assert.rejects(available('o/r', on({ ...published('v0.2.0'), tag_name: '../x' })), /no usable version/);
  await assert.rejects(available('o/r', on(published('v0.2.0', 'evil/r'))), /published by o\/r/);
  await assert.rejects(available('../x', on(published('v0.2.0'))), /not a repository/);
  const notSha = (async (url: string) => (url.endsWith('/latest') ? answer(published('v0.2.0')) : answer('<html>'))) as unknown as typeof fetch;
  await assert.rejects(available('o/r', notSha), /does not say a sha256/);
});

test('shouldHashWhatWasDownloadedAndSeeNoBusyRunsInAnEmptyHome', () => {
  assert.equal(sha256(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.deepEqual(busy(tmp()), []);
});

test('shouldGiveOnlyTheVersionOfTheLatestReleaseAndRefuseBadOnes', async () => {
  const on = (body: unknown, ok = true) => (async () => answer(body, ok)) as unknown as typeof fetch;
  assert.equal(await latestVersion('o/r', on(published('v0.2.0'))), 'v0.2.0');
  await assert.rejects(latestVersion('o/r', on({ tag_name: '../x' })), /no usable version/);
  await assert.rejects(latestVersion('o/r', on({}, false)), /GitHub answered 404/);
  await assert.rejects(latestVersion('../x', on(published('v0.2.0'))), /not a repository/);
});
