import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forgejoAuth, forgejoRemote, forgejoRepos, readForgejo } from '../src/adapters/forgejo.ts';
import type { Post } from '../src/adapters/github-app.ts';
import { repoSlug, shipRefusal } from '../src/domain/ship.ts';

const FJ_URL = 'https://valentin.asymptote-decibel.ts.net';
const FJ_HOST = 'valentin.asymptote-decibel.ts.net';

const makeHome = () => {
  const dir = mkdtempSync(join(tmpdir(), 'df-fj-'));
  writeFileSync(join(dir, 'forgejo-token'), 'fj-secret-token\n', { mode: 0o600 });
  writeFileSync(join(dir, 'forgejo.json'), JSON.stringify({ url: `${FJ_URL}/`, user: 'valentin', tokenFile: 'forgejo-token' }));
  return dir;
};

test('shouldReturnNullWhenHomeHasNoForgejoFile', () => {
  assert.equal(readForgejo(mkdtempSync(join(tmpdir(), 'df-fj-empty-'))), null);
});

test('shouldReadForgejoConfigAndNormalizeTrailingSlash', () => {
  const cfg = readForgejo(makeHome())!;
  assert.equal(cfg.url, FJ_URL);
  assert.equal(cfg.host, FJ_HOST);
  assert.equal(cfg.user, 'valentin');
});

test('shouldRefuseNonHttpsForgejoUrlOrReadableTokenFile', () => {
  const dir = makeHome();
  writeFileSync(join(dir, 'forgejo.json'), JSON.stringify({ url: 'http://100.119.147.8:3000', user: 'valentin', tokenFile: 'forgejo-token' }));
  assert.throws(() => readForgejo(dir), /must start with https:\/\//);

  const dir2 = makeHome();
  chmodSync(join(dir2, 'forgejo-token'), 0o644);
  assert.throws(() => readForgejo(dir2), /can be read by others/);
});

test('shouldAnchorForgejoRepoSlugAndAllowlistToConfiguredHost', () => {
  const hosts = ['github.com', FJ_HOST];
  const allowed = ['valentin/piano-coach'];
  for (const url of [
    `${FJ_URL}/valentin/piano-coach.git`,
    `${FJ_URL}/valentin/piano-coach`,
    `ssh://git@${FJ_HOST}:2222/valentin/piano-coach.git`,
    `git@${FJ_HOST}:Valentin/Piano-Coach.git`,
  ]) {
    assert.equal(repoSlug(url, hosts)?.toLowerCase(), 'valentin/piano-coach', url);
    assert.equal(shipRefusal(url, allowed, hosts), null, url);
  }
  for (const bad of [
    `https://evil.example/${FJ_HOST}/valentin/piano-coach.git`,
    `https://${FJ_HOST}.evil.example/valentin/piano-coach.git`,
    `http://${FJ_HOST}/valentin/piano-coach.git`,
    `${FJ_URL}/valentin/other.git`,
    `${FJ_URL}/valentin/../piano-coach.git`,
  ]) {
    assert.match(shipRefusal(bad, allowed, hosts) ?? '', /allowlist/, bad);
  }
});

test('shouldGiveGitTheForgejoTokenThroughEnvironmentOnly', () => {
  const cfg = readForgejo(makeHome())!;
  const env = forgejoAuth(cfg)('valentin/piano-coach');
  assert.equal(env.GIT_CONFIG_COUNT, '1');
  assert.equal(env.GIT_CONFIG_KEY_0, `http.${FJ_URL}/.extraheader`);
  assert.equal(env.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from('valentin:fj-secret-token').toString('base64')}`);
});

test('shouldListOnlyPushableNonMirrorForgejoRepos', () => {
  const cfg = readForgejo(makeHome())!;
  const asked: { url: string; headers: string[] }[] = [];
  const post: Post = (url, headers) => {
    asked.push({ url, headers });
    return JSON.stringify([
      { full_name: 'valentin/infrastructure', mirror: false, permissions: { push: true } },
      { full_name: 'valentin/piano-coach', mirror: true, permissions: { push: true } },
      { full_name: 'other/readonly', mirror: false, permissions: { push: false } },
    ]);
  };
  assert.deepEqual(forgejoRepos(cfg, post), ['valentin/infrastructure']);
  assert.equal(asked[0]!.url, `${FJ_URL}/api/v1/user/repos?limit=100`);
  assert.ok(asked[0]!.headers.includes('Authorization: token fj-secret-token'));
});

test('shouldPollForgejoActionsDeployJobStatusAccurately', () => {
  const cfg = readForgejo(makeHome())!;
  const sha = 'a'.repeat(40);
  const pollWith = (runs: unknown[]) => {
    const post: Post = (url, headers) => {
      assert.equal(url, `${FJ_URL}/api/v1/repos/valentin/piano-coach/actions/tasks`);
      assert.ok(headers.includes('Authorization: token fj-secret-token'));
      return JSON.stringify({ workflow_runs: runs });
    };
    return forgejoRemote('/nonexistent', `${FJ_URL}/valentin/piano-coach.git`, 'main', 'deploy.yml', cfg, 'deploy', () => null, post).deploy(sha);
  };

  assert.equal(pollWith([]), 'pending');
  assert.equal(pollWith([{ head_sha: sha, workflow_id: 'deploy.yml', name: 'deploy', status: 'running' }]), 'pending');
  assert.equal(pollWith([{ head_sha: sha, workflow_id: 'deploy.yml', name: 'deploy', status: 'waiting' }]), 'pending');
  assert.equal(pollWith([{ head_sha: sha, workflow_id: 'deploy.yml', name: 'deploy', status: 'failure' }]), 'failure');
  assert.equal(pollWith([{ head_sha: sha, workflow_id: 'deploy.yml', name: 'build', status: 'success' }]), 'unknown');
  assert.equal(pollWith([
    { head_sha: sha, workflow_id: 'deploy.yml', name: 'build', status: 'success' },
    { head_sha: sha, workflow_id: 'deploy.yml', name: 'deploy', status: 'success' },
  ]), 'success');
});

test('shouldSquashPushAndRevertAgainstLocalBareRepoWithForgejoRemote', () => {
  const dir = mkdtempSync(join(tmpdir(), 'df-fj-git-'));
  const origin = join(dir, 'origin.git');
  const work = join(dir, 'work');
  const git = (args: string[], cwd?: string) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git(['init', '--bare', '-b', 'main', origin]);
  git(['clone', origin, work]);
  git(['config', 'user.name', 'test'], work);
  git(['config', 'user.email', 'test@example.invalid'], work);
  writeFileSync(join(work, 'a.txt'), 'v1\n');
  git(['add', 'a.txt'], work);
  git(['commit', '-m', 'base'], work);
  const base = git(['rev-parse', 'HEAD'], work);
  git(['push', 'origin', 'main'], work);

  writeFileSync(join(work, 'a.txt'), 'v2\n');
  git(['commit', '-am', 'candidate'], work);
  const candidate = git(['rev-parse', 'HEAD'], work);

  const cfg = readForgejo(makeHome())!;
  // Allowlist blocks squash when refused
  const blocked = forgejoRemote(work, origin, 'main', 'deploy.yml', cfg, 'deploy', () => 'blocked by allowlist');
  assert.throws(() => blocked.squash(base, candidate, 'ship'), /blocked by allowlist/);

  const remote = forgejoRemote(work, origin, 'main', 'deploy.yml', cfg, 'deploy', () => null);
  assert.equal(remote.head(), base);
  const squashed = remote.squash(base, candidate, 'ship v2');
  remote.push(squashed);
  assert.equal(remote.head(), squashed);

  const reverted = remote.revert(base, squashed, 'revert v2');
  remote.push(reverted);
  assert.equal(remote.reverts(reverted, base, squashed), true);
});
