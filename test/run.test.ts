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

const shipping = (threshold: number | null = 80): RunState =>
  step(step(newRun('r1', 'goal', '/repo', 'abc', limits, threshold), { type: 'defined' }), { type: 'approved' });
const attacking = () => verified(built(shipping()), 'pass', 'pass');
const attacked = (s: RunState, over: Partial<{ proven: string | null; protected: string[]; confidence: number | null; attacked: boolean; notes: string; earned: boolean }> = {}) =>
  step(s, { type: 'attacked', proven: null, protected: [], confidence: 90, attacked: true, notes: 'unchecked: audio', earned: true, ...over });
const asked = () => attacked(attacking(), { confidence: 50 });

test('shouldAttackInsteadOfPreviewWhenTheProjectShips', () => {
  assert.equal(attacking().phase, 'attacking');
  assert.equal(verified(built(shipping(null)), 'pass').phase, 'preview');
});

test('shouldSendAProvenDefectBackToTheBuilder', () => {
  const s = attacked(attacking(), { proven: 'defect report', confidence: null });
  assert.equal(s.phase, 'building');
  assert.equal(s.note, 'defect report');
  let spent = shipping();
  for (const c of ['c1', 'c2', 'c3']) spent = attacked(verified(built(spent, c), 'pass'), { proven: 'defect' });
  assert.equal(spent.escalation?.kind, 'builds');
});

test('shouldShipWhenConfidenceReachesTheThreshold', () => {
  const s = attacked(attacking(), { confidence: 80 });
  assert.equal(s.phase, 'shipping');
  assert.equal(s.decidedBy, 'factory');
  assert.equal(s.confidence, 80);
  assert.equal(attacked(attacking(), { confidence: 79 }).escalation?.kind, 'confidence');
  assert.equal(attacked(attacking(), { confidence: null }).escalation?.kind, 'confidence');
});

test('shouldAskWhenConfidenceIsHighButTheProjectHasNotEarnedUnattendedShipping', () => {
  const s = attacked(attacking(), { confidence: 99, earned: false });
  assert.equal(s.escalation?.kind, 'confidence');
  assert.match(s.escalation!.question, /not yet earned/);
});

test('shouldAskWhenProtectedFilesChangedWhateverTheConfidence', () => {
  assert.equal(attacked(attacking(), { confidence: 100, protected: ['package.json'] }).escalation?.kind, 'protected');
});

test('shouldAskWhenNoAttackTestRan', () => {
  assert.equal(attacked(attacking(), { confidence: 100, attacked: false }).escalation?.kind, 'confidence');
});

test('shouldPutTheReasonsInTheQuestion', () => {
  const stuck = verified(built(shipping()), 'pass', 'unsure');
  const ruled = step(stuck, { type: 'answered', text: 'ok', rulings: { 2: 'pass' } });
  assert.equal(ruled.phase, 'attacking');
  const q = attacked(ruled, { confidence: 55, protected: ['.github/ci.yml'] }).escalation!.question;
  for (const part of ['55', '80', '.github/ci.yml', 'unchecked: audio']) assert.ok(q.includes(part), part);
  let s = building();
  for (const c of ['c1', 'c2', 'c3'])
    s = step(built(s, c), { type: 'verified', results: [{ id: 1, status: 'fail', evidence: 'the score is hidden' }], report: 'r' });
  assert.match(s.escalation!.question, /the score is hidden/);
  assert.doesNotMatch(s.note!, /the score is hidden/);
});

test('shouldLetTheUserShipAnywayOnlyFromAShipDecision', () => {
  for (const stuck of [asked(), attacked(attacking(), { protected: ['x'] }),
    step(attacked(attacking()), { type: 'shipFailed', reason: 'main moved' })]) {
    const s = step(stuck, { type: 'forceShip' });
    assert.equal(s.phase, 'shipping');
    assert.equal(s.decidedBy, 'user');
  }
  assert.throws(() => step(failThreeTimes(), { type: 'forceShip' }), InvalidTransition);
});

test('shouldLetTheUserShipABuildThatOnlyAnAttackStopped', () => {
  let s = shipping();
  for (const c of ['c1', 'c2']) s = verified(built(s, c), 'fail');
  const stuck = attacked(verified(built(s, 'c3'), 'pass'), { proven: 'the attack found a defect' });
  assert.equal(stuck.escalation!.kind, 'builds');
  assert.equal(step(stuck, { type: 'forceShip' }).phase, 'shipping');
});

test('shouldRebuildWhenTheUserAnswersAShipDecision', () => {
  let s = shipping();
  for (const c of ['c1', 'c2']) s = verified(built(s, c), 'fail');
  const stuck = attacked(verified(built(s, 'c3'), 'pass'), { confidence: 10 });
  const again = step(stuck, { type: 'answered', text: 'cover page two' });
  assert.equal(again.phase, 'building');
  assert.equal(again.buildAllowance, 4);
  const failed = step(attacked(attacking()), { type: 'shipFailed', reason: 'rejected' });
  assert.throws(() => step(failed, { type: 'answered', text: 'x' }), InvalidTransition);
});

test('shouldResumeAttackingWhenNoAttackerWasAvailable', () => {
  const s = step(attacking(), { type: 'noTool', role: 'attacker', reason: 'quota' });
  assert.equal(step(s, { type: 'answered', text: 'back' }).phase, 'attacking');
});

test('shouldFinishAsShippedOrReverted', () => {
  const pushed = step(attacked(attacking()), { type: 'pushing', commit: 'sq' });
  assert.equal(pushed.pushed, 'sq');
  const done = step(pushed, { type: 'shipped' });
  assert.equal(done.phase, 'shipped');
  assert.equal(step(pushed, { type: 'rolledBack', reason: 'smoke' }).phase, 'reverted');
  assert.equal(step(done, { type: 'rolledBack', reason: 'asked' }).phase, 'reverted');
  assert.equal(step(pushed, { type: 'shipFailed', reason: 'unknown' }).escalation?.stuck, 'ship');
});

const suspected = (s: RunState = built(building())) =>
  step(s, { type: 'suspect', fault: 'WHY it is faulty', results: results('fail'), report: 'the report' });
const proposed = (s?: RunState) => step(suspected(s), { type: 'fixProposed', question: 'use this fix?' });

test('shouldWaitToFixATestWithoutSpendingABuildWhenTheJudgeSuspectsIt', () => {
  const s = suspected();
  assert.deepEqual([s.phase, s.builds, s.note, s.fault], ['fixing', 1, 'the report', 'WHY it is faulty']);
  assert.equal(proposed().escalation?.kind, 'faulty-test');
  assert.equal(step(s, { type: 'fixRefused', reason: 'touched done.md' }).escalation?.kind, 'fix-refused');
});

test('shouldRecheckTheSameBuildWhenAFixIsApproved', () => {
  const s = step(proposed(), { type: 'fixApproved' });
  assert.deepEqual([s.phase, s.commit, s.builds, s.results.length, s.note, s.fault, s.escalation],
    ['verifying', 'c1', 1, 0, null, null, null]);
});

test('shouldBuildAgainWhenAFixIsRejected', () => {
  const spent = proposed(built(verified(built(verified(built(building()), 'fail'), 'c2'), 'fail'), 'c3'));
  const s = step(spent, { type: 'answered', text: 'the test is right', addRuns: 3 });
  assert.deepEqual([s.phase, s.buildAllowance, s.maxAgentRuns, s.fault], ['building', 4, 15, null]);
  assert.match(s.note!, /the report[\s\S]*the test is right/);
  assert.doesNotMatch(s.note!, /WHY/);
  assert.throws(() => step(spent, { type: 'answered', text: 'x', rulings: { 1: 'pass' } }), InvalidTransition);
});

test('shouldLetASuspicionStartFromAStoppedRun', () => {
  const s = step(failThreeTimes(), { type: 'suspect', fault: 'mistimed shot' });
  assert.deepEqual([s.phase, s.escalation, s.results.length, s.note], ['fixing', null, 1, 'the report']);
});

test('shouldRefuseToSuspectATestWhenThereIsNoBuild', () => {
  const asking = step(building(), { type: 'asked', role: 'builder', question: 'q' });
  assert.throws(() => step(asking, { type: 'suspect', fault: 'x' }), InvalidTransition);
});

test('shouldRefuseToSuspectATestWhenTheRunHasPushed', () => {
  const pushed = step(attacked(attacking()), { type: 'pushing', commit: 'sq' });
  const unconfirmed = step(pushed, { type: 'shipFailed', reason: 'unknown' });
  assert.throws(() => step(unconfirmed, { type: 'suspect', fault: 'x' }), InvalidTransition);
});

test('shouldRefuseToApproveAFixWhenNoneIsWaiting', () => {
  assert.throws(() => step(failThreeTimes(), { type: 'fixApproved' }), InvalidTransition);
});

test('shouldRefuseToSuspectATestWhileARedefinitionIsStuck', () => {
  const redefining = step(built(building()), { type: 'redefine', note: 'criterion 1 is wrong' });
  const asking = step(redefining, { type: 'asked', role: 'definer', question: 'which one?' });
  assert.throws(() => step(asking, { type: 'suspect', fault: 'x' }), InvalidTransition);
  const refused = step(suspected(), { type: 'fixRefused', reason: 'r' });
  assert.equal(step(refused, { type: 'suspect', fault: 'again' }).phase, 'fixing');
});

test('shouldKeepTheEarlierFailureWhenABuildIsEmpty', () => {
  let s = verified(built(building()), 'fail');
  const empty = { type: 'buildFailed', report: 'the builder made no new commit' } as const;
  s = step(s, empty);
  assert.equal(s.note, 'the report\n\nthe builder made no new commit');
  assert.equal(s.results.length, 1);
  s = step(s, empty);
  assert.equal(s.escalation?.kind, 'builds');
  assert.equal(s.escalation!.question.split('the builder made no new commit').length, 2);
  assert.match(s.escalation!.question, /the report[\s\S]*criterion 1 fail/);
});

const unfinished = (): RunState[] => {
  const base = newRun('r1', 'goal', '/repo', 'abc', limits);
  return (['defining', 'awaiting-approval', 'building', 'verifying', 'fixing', 'attacking'] as const)
    .map((phase) => ({ ...base, phase }) as RunState).concat(failThreeTimes());
};

test('shouldStopWhenTheRunIsUnfinished', () => {
  for (const state of unfinished()) {
    const s = step(state, { type: 'stop' });
    assert.deepEqual([s.phase, s.escalation], ['stopped', null], state.phase);
  }
});

test('shouldRefuseToStopWhenShippingPushedOrFinished', () => {
  const base = newRun('r1', 'goal', '/repo', 'abc', limits);
  const shipStuck: RunState = { ...base, phase: 'escalated', escalation: { stuck: 'ship', kind: 'ship', question: 'q', progress: 'p' } };
  for (const state of [{ ...base, phase: 'shipping' as const }, shipStuck, { ...base, phase: 'building' as const, pushed: 'c1' }])
    assert.throws(() => step(state, { type: 'stop' }), (e) => e instanceof InvalidTransition && /factory ship[\s\S]*factory rollback/.test(e.message));
  for (const phase of ['preview', 'shipped', 'reverted', 'stopped'] as const)
    assert.throws(() => step({ ...base, phase }, { type: 'stop' }), InvalidTransition, phase);
});

test('shouldRefuseEveryOtherEventWhenStopped', () => {
  const stopped = step(building(), { type: 'stop' });
  for (const event of [{ type: 'approved' }, { type: 'redefine', note: 'x' }, { type: 'answered', text: 'x' },
    { type: 'built', commit: 'c1', vendor: 'v' }, { type: 'forceShip' }, { type: 'suspect', fault: 'x' },
    { type: 'shipFailed', reason: 'x' }, { type: 'rolledBack', reason: 'x' }] as const)
    assert.throws(() => step(stopped, event), InvalidTransition, event.type);
});

test('shouldCheckTheSameBuildAgainWhenItsFailedChecksAreRechecked', () => {
  const s = step(failThreeTimes(), { type: 'recheck' });
  assert.deepEqual([s.phase, s.commit, s.builds, s.results.length, s.escalation], ['verifying', 'c3', 3, 0, null]);
  assert.throws(() => step(building(), { type: 'recheck' }), InvalidTransition);
});
