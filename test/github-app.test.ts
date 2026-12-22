import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appAuth, appJwt, readApp, type Post } from '../src/adapters/github-app.ts';
import { checkShip, githubRemote, syncRepo } from '../src/adapters/github.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const home = () => {
  const dir = mkdtempSync(join(tmpdir(), 'df-app-'));
  writeFileSync(join(dir, 'app.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  writeFileSync(join(dir, 'github-app.json'), JSON.stringify({ appId: '42', installationId: '7', keyFile: 'app.pem' }));
  return dir;
};
const NOW = Date.parse('2026-12-22T10:00:00Z');
/** A GitHub that mints `t1`, `t2`… each valid for an hour, and keeps what it was asked. */
const github = () => {
  const asked: { url: string; headers: string[]; body: any }[] = [];
  const post: Post = (url, headers, body) => {
    asked.push({ url, headers, body: JSON.parse(body!) });
    return JSON.stringify({ token: `t${asked.length}`, expires_at: new Date(NOW + 3_600_000 * asked.length).toISOString() });
  };
  return { asked, post };
};

test('shouldSignTheJwtWithTheAppKeyForAtMostTenMinutes', () => {
  const app = readApp(home())!;
  const [head, claims, signature] = appJwt(app, NOW / 1000).split('.');
  assert.equal(JSON.parse(Buffer.from(head!, 'base64url').toString()).alg, 'RS256');
  const body = JSON.parse(Buffer.from(claims!, 'base64url').toString());
  assert.equal(body.iss, '42');
  assert.ok(body.exp - body.iat <= 600);
  assert.ok(createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, Buffer.from(signature!, 'base64url')));
});

test('shouldAskForATokenOnOneRepositoryWithOnlyContentsAndActions', () => {
  const g = github();
  appAuth(readApp(home())!, g.post, () => NOW)('valentinlineiro/piano-coach');
  assert.equal(g.asked[0]!.url, 'https://api.github.com/app/installations/7/access_tokens');
  assert.deepEqual(g.asked[0]!.body, { repositories: ['piano-coach'], permissions: { contents: 'write', actions: 'read' } });
  assert.match(g.asked[0]!.headers[0]!, /^Authorization: Bearer ey/);
});

test('shouldGiveGitAndGhTheTokenThroughTheEnvironment', () => {
  const env = appAuth(readApp(home())!, github().post, () => NOW)('me/app');
  assert.equal(env.GH_TOKEN, 't1');
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
  assert.equal(env.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from('x-access-token:t1').toString('base64')}`);
});

test('shouldReuseTheTokenUntilFiveMinutesBeforeItExpiresThenAskAgain', () => {
  const g = github(); let now = NOW;
  const auth = appAuth(readApp(home())!, g.post, () => now);
  auth('me/app'); now += 3_000_000; auth('me/app');
  assert.equal(g.asked.length, 1);
  now += 400_000; // 55 minutes in, the token has under five minutes left
  assert.equal(auth('me/app').GH_TOKEN, 't2');
  auth('me/other');
  assert.equal(g.asked.length, 3); // a token is for one repository
});

test('shouldSayTheAppMayNotBeInstalledWhenGitHubRefusesAToken', () => {
  const refuse: Post = () => { throw new Error('curl: (22) The requested URL returned error: 404'); };
  assert.throws(() => appAuth(readApp(home())!, refuse, () => NOW)('me/app'), /installed on it.*404/);
});

test('shouldRefuseAReplyWithoutAToken', () => {
  assert.throws(() => appAuth(readApp(home())!, () => '{"message":"hm"}', () => NOW)('me/app'), /no usable token/);
});

test('shouldUseNoAppWhenTheHomeHasNoAppFile', () => {
  assert.equal(readApp(mkdtempSync(join(tmpdir(), 'df-app-'))), null);
});

test('shouldRefuseAPrivateKeyOthersCanRead', () => {
  const dir = home();
  chmodSync(join(dir, 'app.pem'), 0o644);
  assert.throws(() => readApp(dir), /can be read by others/);
});

test('shouldRefuseAnAppFileMissingASetting', () => {
  const dir = home();
  writeFileSync(join(dir, 'github-app.json'), JSON.stringify({ appId: '42' }));
  assert.throws(() => readApp(dir), /needs appId, installationId and keyFile/);
});

test('shouldPassTheTokenToGhWhenAskingAboutTheDeploy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'df-gh-'));
  const gh = join(dir, 'gh');
  writeFileSync(gh, `#!/bin/sh\necho "$GH_TOKEN" > '${join(dir, 'seen')}'\necho '[]'\n`, { mode: 0o755 });
  const remote = githubRemote('/nonexistent', 'https://github.com/valentinlineiro/piano-coach.git', 'main', 'deploy.yml', gh, 'deploy', undefined,
    appAuth(readApp(home())!, github().post, () => NOW));
  assert.equal(remote.deploy('abc'), 'pending');
  assert.equal(readFileSync(join(dir, 'seen'), 'utf8').trim(), 't1');
});

test('shouldRefuseAnSshOriginWhenShippingWithTheApp', () => {
  const repo = mkdtempSync(join(tmpdir(), 'df-repo-'));
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'git@github.com:valentinlineiro/piano-coach.git']);
  const never = () => { throw new Error('asked for a token'); };
  assert.throws(() => checkShip(repo, 'main', 'x', false, never, () => null), /https url/); // registered
});

// ---- syncRepo: the factory's own clone follows origin ----
const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' }).trim();
/** A bare "GitHub" with one commit on main; `push` adds a commit from a second clone. */
const origin = () => {
  const dir = mkdtempSync(join(tmpdir(), 'df-sync-'));
  const bare = join(dir, 'origin.git'), seed = join(dir, 'seed');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  execFileSync('git', ['clone', '-q', bare, seed]);
  writeFileSync(join(seed, 'a.txt'), '1'); sh(seed, 'add', '-A'); sh(seed, 'commit', '-qm', 'one'); sh(seed, 'push', '-q', 'origin', 'HEAD:main');
  return { dir, bare, repo: join(dir, 'code/app'), push: () => { writeFileSync(join(seed, 'b.txt'), '2'); sh(seed, 'add', '-A'); sh(seed, 'commit', '-qm', 'two'); sh(seed, 'push', '-q', 'origin', 'HEAD:main'); return sh(seed, 'rev-parse', 'HEAD'); } };
};
const noAuth = () => ({}), allow = () => null;
test('shouldCloneWhenTheRepoIsMissing', () => {
  const o = origin();
  syncRepo(o.repo, 'main', o.bare, noAuth, allow);
  assert.equal(sh(o.repo, 'rev-parse', 'HEAD'), sh(o.bare, 'rev-parse', 'main'));
});
test('shouldFastForwardWhenOriginMoved', () => {
  const o = origin(); syncRepo(o.repo, 'main', o.bare, noAuth, allow);
  const moved = o.push(); syncRepo(o.repo, 'main', undefined, noAuth, allow);
  assert.equal(sh(o.repo, 'rev-parse', 'HEAD'), moved);
});
test('shouldRefuseToUpdateACloneWithUncommittedChanges', () => {
  const o = origin(); syncRepo(o.repo, 'main', o.bare, noAuth, allow);
  writeFileSync(join(o.repo, 'a.txt'), 'mine'); o.push();
  assert.throws(() => syncRepo(o.repo, 'main', undefined, noAuth, allow), /uncommitted changes/);
  assert.equal(readFileSync(join(o.repo, 'a.txt'), 'utf8'), 'mine');
});
test('shouldRefuseToRewriteACloneWithCommitsOriginDoesNotHave', () => {
  const o = origin(); syncRepo(o.repo, 'main', o.bare, noAuth, allow);
  writeFileSync(join(o.repo, 'c.txt'), 'x'); sh(o.repo, 'add', '-A'); sh(o.repo, 'commit', '-qm', 'mine'); const mine = sh(o.repo, 'rev-parse', 'HEAD'); o.push();
  assert.throws(() => syncRepo(o.repo, 'main', undefined, noAuth, allow), /does not rewrite/);
  assert.equal(sh(o.repo, 'rev-parse', 'HEAD'), mine);
});
test('shouldRefuseToMoveACloneThatIsOnAnotherBranch', () => {
  const o = origin(); syncRepo(o.repo, 'main', o.bare, noAuth, allow); sh(o.repo, 'checkout', '-qb', 'wip');
  assert.throws(() => syncRepo(o.repo, 'main', undefined, noAuth, allow), /is on wip/);
});
test('shouldNotCloneARepositoryOffTheAllowlist', () => {
  const repo = join(mkdtempSync(join(tmpdir(), 'df-sync-')), 'code/other');
  assert.throws(() => syncRepo(repo, 'main', 'https://github.com/me/other.git', () => { throw new Error('asked for a token'); }), /allowlist/);
  assert.equal(existsSync(repo), false);
});
test('shouldAskToSetShipUrlWhenTheRepoIsMissingAndHasNone', () => {
  assert.throws(() => syncRepo('/nonexistent/x', 'main', undefined, noAuth, allow), /no ship.url/);
});

test('shouldNotUpdateAnExistingCloneWhoseOriginIsOffTheAllowlist', () => {
  const o = origin(); syncRepo(o.repo, 'main', o.bare, noAuth, allow);
  const before = sh(o.repo, 'rev-parse', 'HEAD'); o.push();
  assert.throws(() => syncRepo(o.repo, 'main', undefined, () => { throw new Error('asked for a token'); }), /allowlist/);
  assert.equal(sh(o.repo, 'rev-parse', 'HEAD'), before);
});
