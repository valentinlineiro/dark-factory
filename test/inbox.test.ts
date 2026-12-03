import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needOf } from '../src/application/inbox.ts';
import { newRun, type Escalation, type Phase, type RunState } from '../src/domain/run.ts';

const base = newRun('r1', 'goal', '/repo', 'abc', { builds: 3, agentRuns: 12, hours: 4 });
const at = (phase: Phase): RunState => ({ ...base, phase });
const stopped = (kind: Escalation['kind']): RunState =>
  ({ ...at('escalated'), escalation: { stuck: 'builder', kind, question: 'q', progress: 'p' } });

test('shouldNeedNothingWhenARunIsBusy', () => {
  assert.equal(needOf(at('awaiting-approval'), [], true), null);
});

test('shouldAskForApprovalWhenDoneIsWaiting', () => {
  assert.equal(needOf(at('awaiting-approval'), [], false), 'approval');
});

test('shouldAskForTheDecisionThatMatchesTheStopWhenARunIsEscalated', () => {
  assert.equal(needOf(stopped('faulty-test'), [], false), 'test-fix');
  assert.equal(needOf(stopped('protected'), [], false), 'ship');
  assert.equal(needOf(stopped('confidence'), [], false), 'ship');
  assert.equal(needOf(stopped('ship'), [], false), 'stopped-ship');
  for (const kind of ['question', 'blocked', 'builds', 'unsure', 'limit', 'no-tool', 'fix-refused'] as const)
    assert.equal(needOf(stopped(kind), [], false), 'answer', kind);
});

test('shouldAskForAVerdictOnlyUntilOneIsGiven', () => {
  for (const phase of ['shipped', 'reverted', 'preview'] as const) {
    assert.equal(needOf(at(phase), [{ kind: 'event' }], false), 'verdict', phase);
    assert.equal(needOf(at(phase), [{ kind: 'verdict' }], false), null, phase);
  }
});

test('shouldOfferToResumeWhenARunStoppedMidStep', () => {
  for (const phase of ['defining', 'building', 'verifying', 'fixing', 'attacking', 'shipping'] as const)
    assert.equal(needOf(at(phase), [], false), 'resume', phase);
});

test('shouldWaitForNothingWhenStopped', () => {
  assert.equal(needOf(at('stopped'), [], false), null);
});
