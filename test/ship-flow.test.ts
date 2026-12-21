import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubRemote } from '../src/adapters/github.ts';
import { ship, rollback } from '../src/application/ship.ts';
import { newRun, step, type Event, type RunState } from '../src/domain/run.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
const wait = { pollMs: 5, timeoutMs: 80 };
const completed = (conclusion: string) => JSON.stringify([{ databaseId: 7, status: 'completed', conclusion }]);
const jobs = (deploy: string) => JSON.stringify({ jobs: [{ name: 'build', conclusion: deploy }, { name: 'deploy', conclusion: deploy }] });

/** gh answers with each reply in turn, repeating the last. "ERR" makes it fail. */
function setup(...replies: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'df-ship-'));
  const origin = join(dir, 'origin.git'), work = join(dir, 'work'), host = join(dir, 'host.git');
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(dir, 'clone', '-q', origin, work);
  writeFileSync(join(work, 'a.txt'), 'base');
  git(work, 'add', '-A'); git(work, 'commit', '-qm', 'base'); git(work, 'push', '-q', 'origin', 'HEAD:main');
  const base = git(work, 'rev-parse', 'HEAD');
  writeFileSync(join(work, 'x.pdf'), 'licensed');
  git(work, 'add', '-A'); git(work, 'commit', '-qm', 'oops');
  rmSync(join(work, 'x.pdf'));
  writeFileSync(join(work, 'feature.ts'), 'done');
  git(work, 'add', '-A'); git(work, 'commit', '-qm', 'feature');
  const candidate = git(work, 'rev-parse', 'HEAD');
  git(dir, 'clone', '-q', '--bare', origin, host);
  git(host, 'fetch', '-q', work, `${candidate}:refs/heads/candidate`);

  const queue = join(dir, 'replies');
  writeFileSync(queue, (replies.length ? replies : [completed('success')]).join('\n') + '\n');
  const jobsFile = join(dir, 'jobs');
  writeFileSync(jobsFile, jobs('success'));
  const gh = join(dir, 'gh');
  writeFileSync(gh, `#!/usr/bin/env bash
if [ "$2" = view ]; then cat '${jobsFile}'; exit 0; fi
line="$(head -n1 '${queue}')"
if [ "$(wc -l < '${queue}')" -gt 1 ]; then sed -i 1d '${queue}'; fi
echo "$*" >> '${dir}/gh.log'
[ "$line" = ERR ] && exit 1
echo "$line"
`);
  chmodSync(gh, 0o755);

  const remote = githubRemote(host, origin, 'main', 'deploy.yml', gh, 'deploy', () => null); // a local bare repository stands in for GitHub
  let state: RunState = { ...newRun('r1', 'add the thing', work, base, { builds: 3, agentRuns: 20, hours: 4 }, 80),
    phase: 'shipping', commit: candidate };
  const apply = (s: RunState, e: Event) => (state = step(s, e));
  const main = () => git(origin, 'rev-parse', 'main');
  const tree = (commit: string) => git(origin, 'rev-parse', `${commit}^{tree}`);
  /** Someone else pushes to main. */
  const interloper = () => {
    const other = join(dir, 'other');
    git(dir, 'clone', '-q', origin, other);
    writeFileSync(join(other, 'theirs.txt'), 'theirs');
    git(other, 'add', '-A'); git(other, 'commit', '-qm', 'theirs'); git(other, 'push', '-q', 'origin', 'HEAD:main');
    return git(other, 'rev-parse', 'HEAD');
  };
  const go = (from = state) => ship(remote, from, apply, wait);
  const skipDeploy = () => writeFileSync(jobsFile, jobs('skipped'));
  return { dir, origin, host, base, candidate, remote, apply, main, tree, interloper, go, skipDeploy, state: () => state };
}

test('shouldPushOneCommitWithTheVerifiedTree', async () => {
  const s = setup();
  const done = await s.go();
  assert.equal(done.phase, 'shipped');
  assert.equal(s.main(), done.pushed);
  assert.equal(git(s.origin, 'rev-parse', 'main^@'), s.base);
  assert.equal(s.tree('main'), git(s.host, 'rev-parse', `${s.candidate}^{tree}`));
  assert.match(readFileSync(join(s.dir, 'gh.log'), 'utf8'), new RegExp(`--workflow deploy.yml --commit ${done.pushed}`));
});

test('shouldNeverPublishAFileTheBuilderRemovedLater', async () => {
  const s = setup();
  await s.go();
  assert.doesNotMatch(git(s.origin, 'log', '--all', '--name-only'), /x\.pdf/);
});

test('shouldNotPushWhenMainMoved', async () => {
  const s = setup();
  const theirs = s.interloper();
  const out = await s.go();
  assert.equal(out.escalation?.kind, 'ship');
  assert.equal(s.main(), theirs);
  assert.equal(out.pushed, null);
});

test('shouldResumeWithoutPushingAgainWhenInterrupted', async () => {
  const s = setup();
  const commit = s.remote.squash(s.base, s.candidate, 'factory: x');
  s.remote.push(commit);
  const out = await s.go({ ...s.state(), pushed: commit });
  assert.equal(out.phase, 'shipped');
  assert.equal(s.main(), commit);
  const later = setup(); // recorded, killed before the push landed
  const unsent = later.remote.squash(later.base, later.candidate, 'factory: x');
  assert.equal((await later.go({ ...later.state(), pushed: unsent })).phase, 'shipped');
  assert.equal(later.main(), unsent);
});

test('shouldRevertWhenTheDeployFails', async () => {
  const s = setup(completed('failure'), completed('success'));
  const out = await s.go();
  assert.equal(out.phase, 'reverted');
  assert.equal(s.tree('main'), s.tree(s.base));
  assert.equal(git(s.origin, 'rev-parse', 'main^'), out.pushed);
  assert.match(out.note!, /succeeded/);
});

test('shouldOnlyWaitWhenTheRevertIsAlreadyThere', async () => {
  const s = setup();
  const commit = s.remote.squash(s.base, s.candidate, 'factory: x');
  s.remote.push(commit);
  const undo = s.remote.revert(s.base, commit, 'undo');
  s.remote.push(undo);
  const out = await s.go({ ...s.state(), pushed: commit });
  assert.equal(out.phase, 'reverted');
  assert.equal(s.main(), undo);
});

test('shouldLeaveMainAloneWhenTheOutcomeIsUnknown', async () => {
  for (const reply of ['ERR', completed('skipped'), '[]']) {
    const s = setup(reply);
    const out = await s.go();
    assert.equal(out.escalation?.kind, 'ship', reply);
    assert.equal(s.main(), out.pushed, reply);
  }
  assert.equal((await setup('ERR', completed('success')).go()).phase, 'shipped');
});

test('shouldNotRevertOverSomeoneElsesCommit', async () => {
  const s = setup();
  const shipped = await s.go();
  const theirs = s.interloper();
  const out = await rollback(s.remote, shipped, s.apply, wait, 'asked');
  assert.equal(out.escalation?.kind, 'ship');
  assert.match(out.escalation!.question, /by hand/);
  assert.equal(s.main(), theirs);
});

test('shouldRollBackOnRequestAfterAnUnknownOutcome', async () => {
  const s = setup('[]');
  const stuck = await s.go();
  const out = await rollback(s.remote, stuck, s.apply, wait, 'asked');
  assert.equal(out.phase, 'reverted');
  assert.equal(s.tree('main'), s.tree(s.base));
  assert.match(out.note!, /could not be confirmed/);
});

test('shouldKeepTheRunUnshippedWhenThePushIsRejected', async () => {
  const s = setup();
  const hook = join(s.origin, 'hooks/pre-receive');
  mkdirSync(join(s.origin, 'hooks'), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\necho "protected branch" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const out = await s.go();
  assert.equal(out.escalation?.kind, 'ship');
  assert.match(out.escalation!.question, /rejected|protected/);
  assert.equal(s.main(), s.base);
});

test('shouldNotClaimShippedWhenTheDeployJobNeverRan', async () => {
  const s = setup(completed('success'));
  s.skipDeploy();
  const out = await s.go();
  assert.equal(out.escalation?.kind, 'ship');
  assert.equal(s.main(), out.pushed);
});

test('shouldNotSendAgainWhatSomeoneRemoved', async () => {
  const s = setup('[]');
  const stuck = await s.go();
  assert.equal(stuck.sent, true);
  git(s.origin, 'update-ref', 'refs/heads/main', s.base);
  const again = await s.go(s.apply(stuck, { type: 'forceShip' }));
  assert.equal(again.escalation?.kind, 'ship');
  assert.match(again.escalation!.question, /removed/);
  assert.equal(s.main(), s.base);
});
