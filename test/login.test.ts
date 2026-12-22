import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { login, type LoginDeps } from '../src/application/login.ts';
import { privateLoginDir } from '../src/adapters/home.ts';
import { LOGIN_COMMAND } from '../src/adapters/tools.ts';

function world(code = 0, has = (_program: string) => true) {
  const said: string[] = [], calls: string[] = [];
  const deps: LoginDeps = {
    root: '/data', commands: { claude: ['claude', 'auth', 'login'], agy: ['agy'] },
    available: has, prepare: (dir) => calls.push(`prepare ${dir}`), run: (dir, argv) => { calls.push(`run ${dir} ${argv.join(' ')}`); return code; }, say: (m) => said.push(m),
  };
  return { deps, said, calls };
}

test('shouldSignTheToolInIntoItsOwnLoginFolderAfterMakingItPrivateWhenTheToolIsKnown', () => {
  const w = world();
  assert.equal(login(w.deps, 'claude'), 0);
  assert.deepEqual(w.calls, ['prepare /data/logins/claude', 'run /data/logins/claude claude auth login']);
  assert.match(w.said.join('\n'), /factory doctor/);
});

test('shouldRefuseAToolItDoesNotKnowAndRunNothing', () => {
  const w = world();
  assert.throws(() => login(w.deps, '../etc'), /no such tool: \.\.\/etc \(claude, agy\)/);
  assert.throws(() => login(w.deps, 'constructor'), /no such tool/);
  assert.deepEqual(w.calls, []);
});

test('shouldRefuseAToolTheAgentImageDoesNotHaveAndRunNothing', () => {
  const w = world(0, (program) => program !== 'agy');
  assert.throws(() => login(w.deps, 'agy'), /agy is not in the agent image \(Antigravity has no public installer/);
  assert.deepEqual(w.calls, []);
  assert.equal(login(w.deps, 'claude'), 0);
});

test('shouldReportAndPassOnTheExitCodeWhenTheSignInDoesNotFinish', () => {
  const w = world(130);
  assert.equal(login(w.deps, 'agy'), 130);
  assert.match(w.said.join('\n'), /agy exited with 130/);
  assert.doesNotMatch(w.said.join('\n'), /Done/);
});

test('shouldMakeTheLoginFolderAndTheOnesAboveItPrivateWhenSigningIn', () => {
  const home = join(mkdtempSync(join(tmpdir(), 'df-login-')), 'df');
  privateLoginDir(join(home, 'logins/claude'));
  for (const d of [home, join(home, 'logins'), join(home, 'logins/claude')]) assert.equal(statSync(d).mode & 0o777, 0o700);
});

test('shouldHaveASignInForEveryToolTheFactoryCanUse', () => {
  assert.deepEqual(Object.keys(LOGIN_COMMAND).sort(), ['agy', 'claude', 'opencode']);
});
