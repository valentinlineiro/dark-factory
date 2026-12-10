import { test } from 'node:test';
import assert from 'node:assert/strict';
import { northStar, type RunFacts } from '../src/domain/star.ts';

const run = (over: Partial<RunFacts>): RunFacts => ({ phase: 'shipped', afterApproval: 0, verdict: 'yes', rolledBack: false, ...over });

test('shouldCountAShipAsCleanOnlyWhenNoTouchAfterApprovalAndTheVerdictIsYes', () => {
  const star = northStar([
    run({}),                         // clean
    run({ afterApproval: 2, verdict: null }), // needed the user, no verdict: counts as unjudged only
    run({ verdict: null }),          // waiting for a verdict
    run({ phase: 'preview', verdict: null, afterApproval: 1 }),
    run({ phase: 'stopped', afterApproval: null, verdict: null }), // never approved
  ]);
  assert.deepEqual(star, { approved: 4, clean: 1, wrong: 0, awaitingVerdict: 1, unjudged: 2 });
});

test('shouldCountARollbackOrANoAsWrongWhateverElseIsTrue', () => {
  const star = northStar([run({ rolledBack: true, phase: 'reverted' }), run({ verdict: 'no' }), run({ rolledBack: true })]);
  assert.deepEqual([star.wrong, star.clean], [3, 0]);
});
