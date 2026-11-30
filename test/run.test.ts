import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRun, step, charge, limitReached, InvalidTransition, type RunState, type CriterionResult, type Status } from '../src/domain/run.ts';

const limits = { builds: 3, agentRuns: 12, hours: 4 };
const results = (...statuses: Status[]): CriterionResult[] =>
  statuses.map((status, i) => ({ id: i + 1, status, evidence: 'seen' }));
const building = (): RunState =>
  step(step(newRun('r1', 'goal', '/repo', 'abc', limits), { type: 'defined' }), { type: 'approved' });
const built = (s: RunState, commit = 'c1') => step(s, { type: 'built', commit, vendor: 'anthropic' });
const verified = (s: RunState, ...st: Status[]) => step(s, { type: 'verified', results: results(...st), report: 'the report' });
const failThreeTimes = () => {
  let s = building();
  for (const c of ['c1', 'c2', 'c3']) s = verified(built(s, c), 'fail');
  return s;
};

test('shouldReachPreviewWhenEveryCriterionPasses', () => {
  assert.equal(verified(built(building()), 'pass', 'pass').phase, 'preview');
});

test('shouldRebuildWithTheReportWhenACriterionFailsAndBuildsRemain', () => {
  const s = verified(built(building()), 'fail', 'unsure');
  assert.equal(s.phase, 'building');
  assert.equal(s.note, 'the report');
});

test('shouldEscalateWhenTheThirdBuildFails', () => {
  const s = failThreeTimes();
  assert.equal(s.phase, 'escalated');
  assert.equal(s.escalation?.kind, 'builds');
});

test('shouldEscalateWhenAnyCriterionIsUnsureAndNoneFail', () => {
  const s = verified(built(building()), 'pass', 'unsure');
  assert.equal(s.phase, 'escalated');
  assert.equal(s.escalation?.kind, 'unsure');
});

test('shouldNeverReachPreviewWhenResultsAreEmpty', () => {
  assert.notEqual(verified(built(building())).phase, 'preview');
});

test('shouldGrantOneMoreBuildWhenTheUserAnswersAfterFailedBuilds', () => {
  const s = step(failThreeTimes(), { type: 'answered', text: 'try the other library' });
  assert.equal(s.phase, 'building');
  assert.equal(s.buildAllowance, 4);
  assert.match(s.note!, /try the other library/);
  assert.equal(verified(built(s, 'c4'), 'fail').phase, 'escalated');
});

test('shouldRaiseTheLimitOnlyByTheStatedAmountWhenAnsweringALimitStop', () => {
  const stopped = step(charge(building(), 12, 0), { type: 'limit', role: 'builder', reason: 'agent runs spent' });
  assert.equal(step(stopped, { type: 'answered', text: 'go' }).phase, 'escalated');
  const resumed = step(stopped, { type: 'answered', text: 'go', addRuns: 2 });
  assert.equal(resumed.phase, 'building');
  assert.equal(resumed.maxAgentRuns, 14);
});

test('shouldMarkTheRulingAsTheUsersWhenAnUnsureCriterionIsRuled', () => {
  const stuck = verified(built(building()), 'pass', 'unsure');
  const ok = step(stuck, { type: 'answered', text: 'looks right', rulings: { 2: 'pass' } });
  assert.equal(ok.phase, 'preview');
  assert.equal(ok.results[1].ruledByUser, true);
  assert.equal(ok.results[0].ruledByUser, undefined);
  assert.equal(step(stuck, { type: 'answered', text: 'wrong', rulings: { 2: 'fail' } }).phase, 'building');
});

test('shouldRejectARulingWhenTheCriterionIsNotUnsure', () => {
  const stuck = verified(built(building()), 'pass', 'unsure');
  assert.throws(() => step(stuck, { type: 'answered', text: 'x', rulings: { 1: 'fail' } }), InvalidTransition);
});

test('shouldDropRulingsWhenANewCommitIsBuilt', () => {
  const stuck = verified(built(building()), 'unsure', 'unsure');
  const rebuilding = step(stuck, { type: 'answered', text: 'x', rulings: { 1: 'pass', 2: 'fail' } });
  assert.deepEqual(built(rebuilding, 'c2').results, []);
});

test('shouldReturnToDefiningWhenDoneChanges', () => {
  const s = step(building(), { type: 'redefine', note: 'criterion 2 is wrong' });
  assert.equal(s.phase, 'defining');
  assert.equal(s.note, 'criterion 2 is wrong');
  assert.equal(step(s, { type: 'defined' }).phase, 'awaiting-approval');
});

test('shouldEscalateToTheStuckRoleWhenAnAgentAsks', () => {
  const s = step(building(), { type: 'asked', role: 'builder', question: 'done.md is impossible' });
  assert.equal(s.escalation?.stuck, 'builder');
  assert.equal(step(s, { type: 'answered', text: 'use X' }).phase, 'building');
});

test('shouldResumeVerifyingWhenAnsweringThatTheJudgeHadNoTool', () => {
  const s = step(built(building()), { type: 'noTool', role: 'judge', reason: 'quota' });
  assert.equal(step(s, { type: 'answered', text: 'quota is back' }).phase, 'verifying');
});

test('shouldReportTheLimitWhenAgentRunsOrActiveTimeAreSpent', () => {
  assert.equal(limitReached(building()), null);
  assert.match(limitReached(charge(building(), 12, 0))!, /runs/);
  assert.match(limitReached(charge(building(), 1, 14_400_000))!, /time/);
});

test('shouldRejectBuiltWhenAwaitingApproval', () => {
  const s = step(newRun('r1', 'goal', '/repo', 'abc', limits), { type: 'defined' });
  assert.throws(() => built(s), InvalidTransition);
});

test('shouldCountABuildAsFailedWhenTheBuilderProducedNothing', () => {
  let s = building();
  for (let i = 0; i < 3; i++) s = step(s, { type: 'buildFailed', report: 'no commit' });
  assert.equal(s.builds, 3);
  assert.equal(s.escalation?.kind, 'builds');
});
