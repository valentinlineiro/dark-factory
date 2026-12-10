import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRole, type Pick } from '../src/application/agent.ts';
import type { ContainerRequest, ContainerResult } from '../src/adapters/docker.ts';
import { parseBuilder } from '../src/domain/criteria.ts';

const claude: Pick = { tool: 'claude', model: 'a', vendor: 'anthropic' };
const opencode: Pick = { tool: 'opencode', model: 'b', vendor: 'openai' };
const ok = '{"status":"built"}';

function fake(...replies: Partial<ContainerResult>[]) {
  const calls: ContainerRequest[] = [];
  const run = async (req: ContainerRequest): Promise<ContainerResult> => {
    calls.push(req);
    return { code: 0, stdout: ok, stderr: '', ms: 5, timedOut: false, ...replies[calls.length - 1] };
  };
  return { calls, run, home: () => ({ path: '/home-copy', dispose: () => {} }) };
}
const request = { runId: 'r1', role: 'builder' as const, prompt: 'p', workdir: '/work', mounts: [], images: [], timeoutMs: 10, parse: parseBuilder };

test('shouldRetryOnceThenUseTheNextToolWhenAToolCrashes', async () => {
  const f = fake({ code: 1, stdout: 'boom' }, { stdout: 'no json' });
  const r = await runRole({ ...f, picks: [claude, opencode] }, request);
  assert.ok(r.ok);
  assert.equal(r.vendor, 'openai');
  assert.deepEqual(r.attempts.map((a) => a.tool), ['claude', 'claude', 'opencode']);
});

test('shouldGoToTheNextToolWhenATimedOutToolIsNotToBeRetried', async () => {
  const f = fake({ timedOut: true });
  const r = await runRole({ ...f, picks: [claude, opencode] }, { ...request, nextOnTimeout: true });
  assert.ok(r.ok);
  assert.deepEqual(r.attempts.map((a) => [a.tool, a.error]), [['claude', 'timed out'], ['opencode', undefined]]);
});

test('shouldSkipTheRetryWhenOutOfQuota', async () => {
  const f = fake({ code: 1, stdout: 'Not logged in · Please run /login' });
  const r = await runRole({ ...f, picks: [claude, opencode] }, request);
  assert.deepEqual(r.attempts.map((a) => a.tool), ['claude', 'opencode']);
});

test('shouldFailWhenEveryToolFails', async () => {
  const f = fake(...Array(4).fill({ timedOut: true, code: 137 }));
  const r = await runRole({ ...f, picks: [claude, opencode] }, request);
  assert.equal(r.ok, false);
  assert.equal(r.attempts.length, 4);
});

test('shouldNeverPickTheBuildersVendorWhenJudging', async () => {
  const f = fake();
  const r = await runRole({ ...f, picks: [claude, opencode] }, { ...request, excludeVendor: 'anthropic' });
  assert.ok(r.ok);
  assert.equal(r.vendor, 'openai');
  const none = await runRole({ ...f, picks: [claude] }, { ...request, excludeVendor: 'anthropic' });
  assert.equal(none.ok, false);
  assert.equal(none.attempts.length, 0);
});

test('shouldStopStartingAttemptsWhenTheRunBudgetIsSpent', async () => {
  const f = fake(...Array(4).fill({ code: 1, stdout: 'boom' }));
  const r = await runRole({ ...f, picks: [claude, opencode] }, { ...request, maxAttempts: 1 });
  assert.equal(r.attempts.length, 1);
});

test('shouldMountTheThrowawayHomeOfTheToolItRuns', async () => {
  const f = fake();
  await runRole({ ...f, picks: [claude] }, request);
  assert.deepEqual(f.calls[0].mounts, [{ host: '/home-copy', path: '/home/agent', readOnly: false }]);
});

test('shouldSkipTheRetryWhenThereIsNoCreditOrFreeQuotaLeft', async () => {
  for (const message of ['Error: Insufficient balance.', 'Error: Free usage limit reached.', "You're out of usage credits."]) {
    const r = await runRole({ ...fake({ code: 1, stdout: message }), picks: [claude, opencode] }, request);
    assert.deepEqual(r.attempts.map((a) => a.tool), ['claude', 'opencode'], message);
  }
});

test('shouldRunAttackerAndJudgeWithReadAccessOnly', async () => {
  for (const role of ['attacker', 'judge'] as const) {
    const f = fake();
    await runRole({ ...f, picks: [claude] }, { ...request, role });
    assert.ok(!f.calls[0].argv.includes('--dangerously-skip-permissions'), role);
  }
});

test('shouldKeepTheRejectedAnswerWhenItCannotBeUsed', async () => {
  const f = fake({ stdout: '{"status":"maybe"}' });
  const r = await runRole({ ...f, picks: [claude] }, request);
  assert.equal(r.attempts[0].answer, '{"status":"maybe"}');
  assert.equal(r.attempts[1].answer, undefined);
});

const sentPrompt = (call: ContainerRequest) => call.argv.join('\n');

test('shouldTellTheRetryWhyTheAnswerWasRejected', async () => {
  const f = fake({ stdout: 'no json' }, { stdout: 'no json' });
  await runRole({ ...f, picks: [claude] }, { ...request, prompt: 'build the thing' });
  assert.doesNotMatch(sentPrompt(f.calls[0]), /was rejected/);
  assert.match(sentPrompt(f.calls[1]), /build the thing[\s\S]*Your previous answer was rejected: no JSON object in the output/);
});

test('shouldNotAddARejectionWhenTheToolItselfFailed', async () => {
  const f = fake({ code: 1, stdout: 'boom' }, { code: 1, stdout: 'boom' });
  await runRole({ ...f, picks: [claude] }, request);
  assert.doesNotMatch(sentPrompt(f.calls[1]), /was rejected/);
});

test('shouldSayWhenAnAgentStartsAndWhyItFailed', async () => {
  const f = fake({ code: 1, stdout: 'boom\nsecond line', ms: 120_000 });
  const lines: string[] = [];
  await runRole({ ...f, picks: [claude], say: (m) => lines.push(m) }, request);
  assert.deepEqual(lines, ['builder started: claude a', 'builder failed after 2 min: exit 1: boom',
    'builder started: claude a', 'builder finished (0 min)']);
});

test('shouldPassAKeyByNameAndNotStartAToolThatHasNoneToTheNextOne', async () => {
  const calls: ContainerRequest[] = [];
  const run = async (req: ContainerRequest): Promise<ContainerResult> => { calls.push(req); return { code: 0, stdout: ok, stderr: '', ms: 5, timedOut: false }; };
  const home = (tool: string) => tool === 'claude'
    ? { path: '/h', dispose: () => {}, secretEnv: [], missing: 'no key: set ANTHROPIC_API_KEY' }
    : { path: '/h', dispose: () => {}, secretEnv: ['OPENAI_API_KEY'] };
  const r = await runRole({ run, home, picks: [claude, opencode] }, request);
  assert.ok(r.ok);
  assert.deepEqual(r.attempts.map((a) => a.tool), ['opencode']); // claude never started: no container for it
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]!.secretEnv, ['OPENAI_API_KEY']);
});

test('shouldSayWhichKeyIsMissingWhenNoToolCanUseOne', async () => {
  const home = () => ({ path: '/h', dispose: () => {}, secretEnv: [], missing: 'no key: set ANTHROPIC_API_KEY' });
  const r = await runRole({ run: async () => { throw new Error('no container'); }, home, picks: [claude] }, request);
  assert.ok(!r.ok);
  assert.match(r.reason, /claude: no key: set ANTHROPIC_API_KEY/);
});
