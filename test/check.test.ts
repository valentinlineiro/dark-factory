import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, seen, type CheckDeps } from '../src/application/check.ts';
import { unauthenticated, type ToolName } from '../src/adapters/tools.ts';
import type { Pick } from '../src/application/agent.ts';

const pick = (tool: ToolName, vendor: string): Pick => ({ tool, model: 'm', vendor });
const ready: CheckDeps = { inImage: () => true, unauthenticated: () => null, unreadable: () => null };
const roles = (over: object = {}) => ({ definer: [pick('claude', 'anthropic')], builder: [pick('opencode', 'tencent')], judge: [pick('claude', 'anthropic')], attacker: [pick('claude', 'anthropic')], ...over });

test('shouldFindNothingToReportWhenEveryToolIsInTheImageAndCanAuthenticate', () => {
  const r = check(ready, roles());
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.tools.map((t) => [t.tool, t.ready]), [['claude', true], ['opencode', true]]);
});

test('shouldNameWhyEachToolIsNotReadyAndWhichRolesCannotRunWhenNoneIs', () => {
  const r = check({ ...ready, inImage: (t) => t !== 'agy', unauthenticated: (t) => (t === 'claude' ? 'not signed in: run factory login claude' : null) }, roles({ builder: [pick('agy', 'google')] }));
  assert.deepEqual(r.tools.map((t) => t.detail), ['not signed in: run factory login claude', 'not in the agent image']);
  assert.deepEqual(r.problems, ['definer: no tool is ready, so no run can get past it', 'builder: no tool is ready, so no run can get past it',
    'judge: no tool is ready, so no run can get past it', 'attacker: no tool is ready, so no run can get past it']);
});

test('shouldWarnOfNoFallbackWhenOnlyOneOfSeveralToolsIsReady', () => {
  const r = check({ ...ready, inImage: (t) => t !== 'agy' }, roles({ builder: [pick('agy', 'google'), pick('opencode', 'tencent')] }));
  assert.deepEqual(r.problems, ['builder: one tool ready, no fallback']);
});

test('shouldRequireAnAttackerOutsideEveryReadyBuildersVendor', () => {
  const r = check(ready, roles({ builder: [pick('claude', 'anthropic')] }));
  assert.deepEqual(r.problems, ["attacker: no ready tool outside the builder's vendor (anthropic)"]);
});

test('shouldSeeASignInByItsCredentialFileAndAKeyByItsVariable', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-check-'));
  assert.match(unauthenticated(root, 'claude')!, /factory login claude/);
  mkdirSync(join(root, 'logins/claude/.claude'), { recursive: true });
  writeFileSync(join(root, 'logins/claude/.claude/.credentials.json'), '{}');
  assert.equal(unauthenticated(root, 'claude'), null);
  assert.match(unauthenticated(root, 'claude', 'key', {})!, /no key: set ANTHROPIC_API_KEY/);
  assert.equal(unauthenticated(root, 'claude', 'key', { ANTHROPIC_API_KEY: 'x' }), null);
});

test('shouldNotCallAToolReadyWhenItsQuotaCannotBeReadHere', () => {
  const r = check({ ...ready, unreadable: (t) => (t === 'agy' ? 'agy is not on the PATH here' : null) }, roles({ builder: [pick('agy', 'google')] }));
  assert.deepEqual(r.tools.find((t) => t.tool === 'agy'), { tool: 'agy', ready: false, detail: 'agy is not on the PATH here' });
});

test('shouldReadTheToolsFromTheRecordAndSayWhyWhenItCannotBeTrusted', () => {
  const now = { release: 'v0.1.2', layers: 'abc' };
  assert.deepEqual(seen({ release: 'v0.1.2', layers: 'abc', tools: ['claude'] }, now), { tools: ['claude'] });
  assert.match((seen(null, now) as { why: string }).why, /not been recorded: run factory init/);
  assert.match((seen({ release: 'v0.1.1', layers: 'abc', tools: ['claude'] }, now) as { why: string }).why, /changed since.*run factory init/); // a new release
  assert.match((seen({ release: 'v0.1.2', layers: '', tools: ['claude'] }, now) as { why: string }).why, /changed since/); // agy added after
});
