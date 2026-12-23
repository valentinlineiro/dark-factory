import { test } from 'node:test';
import assert from 'node:assert/strict';
import { health, type HealthDeps } from '../src/application/health.ts';
import type { Pick } from '../src/application/agent.ts';

const pick = (tool: 'claude' | 'opencode' | 'agy', vendor: string): Pick => ({ tool, model: 'm', vendor });
const roles = { definer: [pick('claude', 'anthropic')], builder: [pick('opencode', 'tencent')], judge: [pick('claude', 'anthropic')], attacker: [pick('claude', 'anthropic')] };
const base = (over: Partial<HealthDeps> = {}): HealthDeps => ({
  recorded: { release: 'v1', layers: '', tools: ['claude', 'opencode', 'agy'] }, now: { release: 'v1', layers: '' },
  check: { unauthenticated: () => null, unreadable: () => null }, roles, quota: { reserve: 20, tools: [] }, ...over });

test('shouldReportEveryToolReadyAndNothingBlockedWhenTheImageMatches', () => {
  const h = health(base());
  assert.deepEqual([h.image, h.problems, h.warnings, h.blocked], [null, [], [], false]);
  assert.deepEqual(h.tools.map((t) => [t.tool, t.ready]), [['claude', true], ['opencode', true]]);
});

test('shouldSayWhyTheImageCannotBeTrustedAndCheckNothingElseWhenItChanged', () => {
  const h = health(base({ now: { release: 'v2', layers: '' } }));
  assert.match(h.image!, /changed since the image was recorded: run factory init/);
  assert.deepEqual([h.tools, h.blocked], [[], true]);
  assert.match(health(base({ recorded: null })).image!, /has not been recorded/);
});

test('shouldBlockWhenARoleHasNoToolAndOnlyWarnWhenItHasNoFallback', () => {
  const noClaude = health(base({ check: { unauthenticated: (t) => (t === 'claude' ? 'not signed in: run factory login claude' : null), unreadable: () => null } }));
  assert.equal(noClaude.blocked, true);
  assert.match(noClaude.problems.join('\n'), /definer: no tool is ready/);
  const fallbackless = health(base({ roles: { ...roles, definer: [pick('claude', 'anthropic'), pick('agy', 'google')] }, check: { unauthenticated: (t) => (t === 'agy' ? 'not signed in: run factory login agy' : null), unreadable: () => null } }));
  assert.deepEqual([fallbackless.blocked, fallbackless.problems], [false, ['definer: one tool ready, no fallback']]);
});

test('shouldRepeatWhatTheLastReadingSaidAboutASignInEnding', () => {
  const h = health(base({ quota: { reserve: 20, tools: [{ tool: 'claude', at: '2026-12-23T10:00:00Z', windows: [], signIn: { from: '2026-12-26', to: '2026-12-29' } }] } }));
  assert.equal(h.warnings.length, 1);
  assert.match(h.warnings[0]!, /claude.*sign-in ends between/);
});
