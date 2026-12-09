import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { dockerArgs, type ContainerRequest } from '../src/adapters/docker.ts';
import { tryBuild, trying, untry } from '../src/application/tryit.ts';
import { fakeRun, root, write } from './support/runs.ts';

const ok = { code: 0, stdout: '', stderr: '', ms: 1, timedOut: false };

function repoRun() {
  const base = root();
  const dir = fakeRun(base, 'r1');
  const git = (...a: string[]) => execFileSync('git', ['-C', join(dir, 'work'), ...a], { encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', join(dir, 'work')]);
  write(dir, 'work/a.txt', 'built');
  git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
  const commit = git('rev-parse', 'HEAD');
  execFileSync('git', ['clone', '-q', '--bare', join(dir, 'work'), join(dir, 'host.git')]);
  write(dir, 'state.json', JSON.stringify({ ...JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')), commit }));
  write(dir, 'project.json', JSON.stringify({ install: 'npm ci', serve: 'npm start', url: 'http://localhost:4200' }));
  return { base, dir };
}

test('shouldPublishThePortOnThisMachineOnlyWhenARequestAsksForOne', () => {
  const args = dockerArgs({ name: 'n', argv: ['x'], mounts: [], workdir: '/w', timeoutMs: 1, ports: ['127.0.0.1:4200:4200'] } as ContainerRequest);
  assert.deepEqual(args.slice(args.indexOf('-p'), args.indexOf('-p') + 2), ['-p', '127.0.0.1:4200:4200']);
});

test('shouldInstallThenServeTheRunsCommitAndRememberItWhenTryingABuild', async () => {
  const { base, dir } = repoRun();
  const asked: ContainerRequest[] = [];
  const removed: string[] = [];
  const deps = { root: base, say: () => {}, remove: (n: string) => { removed.push(n); },
    run: async (r: ContainerRequest) => { asked.push(r); assert.ok(existsSync(join(dir, 'try/src/a.txt'))); return ok; } };
  assert.equal(await tryBuild(deps, dir), 'http://127.0.0.1:4200');
  assert.deepEqual(asked.map((r) => [r.argv[2], r.detach ?? false, r.ports]), [['npm ci', false, undefined], ['npm start', true, ['127.0.0.1:4200:4200']]]);
  assert.deepEqual(trying(base), { id: 'r1', url: 'http://127.0.0.1:4200' });
  untry({ root: base, remove: deps.remove });
  assert.equal(trying(base), null);
  assert.deepEqual(removed, ['df-try', 'df-try']);
});

test('shouldNotRememberABuildWhenItsInstallFails', async () => {
  const { base, dir } = repoRun();
  const deps = { root: base, say: () => {}, remove: () => {}, run: async () => ({ ...ok, code: 1, stderr: 'boom' }) };
  await assert.rejects(tryBuild(deps, dir), /install failed:\nboom/);
  assert.equal(trying(base), null);
});
