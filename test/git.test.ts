import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, symlinkSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { head, cloneAt, fetchBundle, changes } from '../src/adapters/git.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'df-'));
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
function repo() {
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'one');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'one');
  return dir;
}

test('shouldBuildFromHeadAndFlagDirtyWhenTheRepoHasUncommittedChanges', () => {
  const source = repo();
  assert.equal(head(source).dirty, false);
  writeFileSync(join(source, 'wip.txt'), 'wip');
  const { commit, dirty } = head(source);
  assert.equal(dirty, true);
  const dest = join(tmp(), 'work');
  cloneAt(source, commit, dest);
  assert.equal(git(dest, 'rev-parse', 'HEAD'), commit);
  assert.equal(existsSync(join(dest, 'wip.txt')), false);
});

test('shouldAddABranchWithoutTouchingTheCheckoutWhenFetchingABundle', () => {
  const source = repo();
  const before = head(source).commit;
  const work = join(tmp(), 'work');
  cloneAt(source, before, work);
  writeFileSync(join(work, 'b.txt'), 'two');
  git(work, 'add', '-A');
  git(work, 'commit', '-qm', 'two');
  const built = git(work, 'rev-parse', 'HEAD');
  const bundle = join(tmp(), 'out.bundle');
  git(work, 'bundle', 'create', bundle, 'HEAD');

  fetchBundle(source, bundle, 'factory/r1');
  assert.equal(git(source, 'rev-parse', 'factory/r1'), built);
  assert.equal(head(source).commit, before);
  assert.equal(git(source, 'branch', '--show-current'), 'main');
  assert.equal(existsSync(join(source, 'b.txt')), false);

  git(source, 'branch', '-f', 'factory/r1', 'main');
  git(source, 'checkout', '-q', 'factory/r1');
  writeFileSync(join(source, 'c.txt'), 'mine');
  git(source, 'add', '-A');
  git(source, 'commit', '-qm', 'mine');
  git(source, 'checkout', '-q', 'main');
  assert.throws(() => fetchBundle(source, bundle, 'factory/r1'));
});

test('shouldReportLinksAndBinariesFromARealRepository', () => {
  const dir = repo();
  const base = git(dir, 'rev-parse', 'HEAD');
  renameSync(join(dir, 'a.txt'), join(dir, 'b.txt'));
  writeFileSync(join(dir, 'i.png'), Buffer.from([0, 1, 2, 0]));
  symlinkSync('/home/agent', join(dir, 'link'));
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'two');
  const found = Object.fromEntries(changes(dir, base, 'HEAD').map((c) => [c.path, c]));
  assert.deepEqual(Object.keys(found).sort(), ['a.txt', 'b.txt', 'i.png', 'link']);
  assert.equal(found['a.txt'].added, false);
  assert.equal(found['b.txt'].added, true);
  assert.equal(found['i.png'].binary, true);
  assert.equal(found['b.txt'].binary, false);
  assert.equal(found['link'].special, true);
});
