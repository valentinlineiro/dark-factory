import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { factoryHome, migrate, repoOf, settingsFile } from '../src/adapters/home.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'df-home-'));
const put = (dir: string, path: string, text = '{}') => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };

test('shouldUseTheEnvironmentsHomeBeforeAnythingElse', () => {
  const code = tmp(); mkdirSync(join(code, 'runs'));
  assert.equal(factoryHome(code, { FACTORY_HOME: '/data/df' }, '/u'), '/data/df');
});

test('shouldKeepUsingTheCheckoutWhileItStillHoldsRunsRecordsOrLogins', () => {
  for (const d of ['runs', 'records', 'logins']) {
    const code = tmp(); mkdirSync(join(code, d));
    assert.equal(factoryHome(code, {}, '/u'), code, d);
  }
});

test('shouldUseADotFolderInTheUsersHomeForACleanCheckout', () => {
  const code = tmp(); put(code, 'settings/tools.json'); put(code, 'projects/example.json'); // shipped files are not data
  assert.equal(factoryHome(code, {}, '/u'), join('/u', '.dark-factory'));
});

test('shouldPreferTheHomesSettingsAndFallBackToTheShippedOnes', () => {
  const code = tmp(), home = tmp();
  put(code, 'settings/tools.json');
  assert.equal(settingsFile(code, home), join(code, 'settings/tools.json'));
  put(home, 'settings/tools.json');
  assert.equal(settingsFile(code, home), join(home, 'settings/tools.json'));
});

test('shouldFindARepositoryBesideTheCheckoutUnlessTheProjectNamesOne', () => {
  const code = join(tmp(), 'factory'), home = tmp();
  put(home, 'projects/a.json', '{}');
  put(home, 'projects/b.json', JSON.stringify({ repo: '/srv/b' }));
  put(home, 'projects/c.json', JSON.stringify({ repo: '~/code/c' }));
  put(home, 'projects/d.json', JSON.stringify({ repo: 'rel/d' }));
  assert.deepEqual(['a', 'b', 'c', 'd', 'none'].map((n) => repoOf(home, code, n, '/u')),
    [join(code, '..', 'a'), '/srv/b', '/u/code/c', join(home, 'rel/d'), join(code, '..', 'none')].map((p) => p.replace(/\/[^/]+\/\.\.\//, '/')));
});

test('shouldMoveDataOutOfTheCheckoutAndCopyTheProjects', () => {
  const code = tmp(), home = join(tmp(), 'df');
  put(code, 'runs/r1/state.json'); put(code, 'records/ship.jsonl'); put(code, 'logins/claude/x'); put(code, 'projects/app.json', '{"a":1}');
  assert.deepEqual(migrate(code, home), ['runs', 'records', 'logins', 'projects (copied)']);
  assert.equal(existsSync(join(code, 'runs')), false);
  assert.ok(existsSync(join(home, 'runs/r1/state.json')) && existsSync(join(home, 'logins/claude/x')));
  assert.equal(readFileSync(join(home, 'projects/app.json'), 'utf8'), '{"a":1}');
  assert.ok(existsSync(join(code, 'projects/app.json')), 'the checkouts own copy stays as an example');
  assert.equal(factoryHome(code, {}, join(home, '..')), join(home, '..', '.dark-factory')); // no longer a legacy checkout
});

test('shouldMoveNothingWhenAHomeAlreadyHoldsDataOrARunIsHeld', () => {
  const code = tmp(), home = tmp();
  put(code, 'runs/r1/state.json'); put(home, 'runs/other/state.json');
  assert.throws(() => migrate(code, home), /already has files/);
  assert.ok(existsSync(join(code, 'runs/r1/state.json')));
  const empty = join(tmp(), 'df');
  put(code, 'runs/r2/lock', String(process.pid)); // this process holds r2
  assert.throws(() => migrate(code, empty), /run r2 is being worked on/);
  assert.ok(existsSync(join(code, 'runs/r1/state.json')) && !existsSync(join(empty, 'runs')));
  assert.throws(() => migrate(code, code), /already in/);
});
