import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { register, unregister, type RegisterDeps } from '../src/application/register.ts';
import { registered, saveRegistered } from '../src/adapters/registry.ts';
import { generateKeyPairSync } from 'node:crypto';
import { installedRepos, type Post } from '../src/adapters/github-app.ts';
import { shipRefusal } from '../src/domain/ship.ts';

const setup = (installed = ['me/app', 'me/other']) => {
  const root = mkdtempSync(join(tmpdir(), 'df-reg-'));
  const said: string[] = [], cloned: string[][] = [];
  const deps: RegisterDeps = { root, installed: () => installed, registered: () => registered(root), save: (l) => saveRegistered(root, l),
    repoOf: (n) => join(root, 'code', n), clone: (...a) => void cloned.push(a), say: (m) => void said.push(m) };
  return { root, deps, said, cloned, project: (n: string) => JSON.parse(readFileSync(join(root, 'projects', `${n}.json`), 'utf8')) };
};

test('shouldRegisterARepositoryTheAppIsInstalledOn', () => {
  const t = setup();
  register(t.deps, 'Me/App');
  assert.deepEqual(registered(t.root), ['me/app']); // as GitHub spells it
  assert.deepEqual(t.project('app'), { repo: '~/code/app', ship: { branch: 'main', workflow: 'deploy.yml', url: 'https://github.com/me/app.git' } });
  assert.deepEqual(t.cloned, [[join(t.root, 'code/app'), 'main', 'https://github.com/me/app.git']]);
  assert.match(t.said[0]!, /add install, checks/);
});

test('shouldRefuseARepositoryTheAppIsNotInstalledOnAndChangeNothing', () => {
  const t = setup();
  assert.throws(() => register(t.deps, 'me/secret'), /not installed on me\/secret/);
  assert.deepEqual(registered(t.root), []);
  assert.equal(existsSync(join(t.root, 'projects')), false);
  assert.deepEqual(t.cloned, []);
});

test('shouldRefuseAnythingThatIsNotOwnerSlashName', () => {
  const t = setup();
  for (const bad of ['app', 'me/app/x', 'https://github.com/me/app', 'me/app;rm'])
    assert.throws(() => register(t.deps, bad), /not owner\/name/, bad);
  for (const name of ['../x', '..', '.hidden']) assert.throws(() => register(t.deps, 'me/app', { name }), /not a project name/, name);
});

test('shouldKeepTheProjectsOwnSettingsWhenItAlreadyHasAFile', () => {
  const t = setup();
  mkdirSync(join(t.root, 'projects'));
  writeFileSync(join(t.root, 'projects/app.json'), JSON.stringify({ install: 'npm ci', repo: '~/elsewhere', ship: { branch: 'main', workflow: 'd.yml', threshold: 90 } }));
  register(t.deps, 'me/app');
  assert.deepEqual(t.project('app'), { install: 'npm ci', repo: '~/elsewhere', ship: { branch: 'main', workflow: 'd.yml', threshold: 90, url: 'https://github.com/me/app.git' } });
  register(t.deps, 'me/app', { branch: 'trunk' }); // a flag given now wins
  assert.equal(t.project('app').ship.branch, 'trunk');
  assert.doesNotMatch(t.said[0]!, /add install/);
});

test('shouldNotListARepositoryTwiceWhenRegisteredAgain', () => {
  const t = setup();
  register(t.deps, 'me/app'); register(t.deps, 'me/app');
  assert.deepEqual(registered(t.root), ['me/app']);
});

test('shouldStopShippingToARepositoryOnceItIsUnregistered', () => {
  const t = setup();
  register(t.deps, 'me/app');
  assert.equal(shipRefusal('https://github.com/me/app.git', registered(t.root)), null);
  unregister(t.deps, 'me/app');
  assert.match(shipRefusal('https://github.com/me/app.git', registered(t.root)) ?? '', /factory register/);
  assert.throws(() => unregister(t.deps, 'me/app'), /not registered/);
});

test('shouldRegisterARepositoryOnForgejoWhenRemoteBaseIsGiven', () => {
  const t = setup(['valentin/piano-coach']);
  register({ ...t.deps, remoteBase: 'https://valentin.asymptote-decibel.ts.net' }, 'valentin/piano-coach');
  assert.deepEqual(registered(t.root), ['valentin/piano-coach']);
  assert.deepEqual(t.project('piano-coach'), {
    repo: '~/code/piano-coach',
    ship: { branch: 'main', workflow: 'deploy.yml', url: 'https://valentin.asymptote-decibel.ts.net/valentin/piano-coach.git' },
  });
});

test('shouldListTheRepositoriesOfTheInstallationWithAReadOnlyToken', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = mkdtempSync(join(tmpdir(), 'df-inst-'));
  writeFileSync(join(dir, 'k.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const asked: { url: string; headers: string[]; body?: string }[] = [];
  const post: Post = (url, headers, body) => {
    asked.push({ url, headers, body });
    return body === undefined ? JSON.stringify({ repositories: [{ full_name: 'me/app' }] }) : JSON.stringify({ token: 'T' });
  };
  assert.deepEqual(installedRepos({ appId: '1', installationId: '7', keyFile: join(dir, 'k.pem') }, post), ['me/app']);
  assert.deepEqual(JSON.parse(asked[0]!.body!), { permissions: { metadata: 'read' } });
  assert.equal(asked[1]!.url, 'https://api.github.com/installation/repositories?per_page=100');
  assert.equal(asked[1]!.body, undefined);
  assert.ok(asked[1]!.headers.includes('Authorization: Bearer T'));
});
