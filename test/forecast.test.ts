import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecast, refusal, shortfall } from '../src/domain/forecast.ts';
import { fits } from '../src/application/forecast.ts';
import type { Window } from '../src/domain/quota.ts';
import type { Cost } from '../src/domain/usage.ts';

const week = (left: number | null, scope = 'all models', resets: string | null = null): Window => ({ scope, window: 'weekly', left, resets });
const cost = (mean: number, attempts = 5, tool = 'claude', scope = 'all models'): Cost => ({ tool, role: 'builder', scope, window: 'weekly', attempts, mean });

test('shouldRefuseAnAttemptWhenTheReadingIsMissingOrSaysNothingAboutTheModel', () => {
  assert.match(refusal(null, 'm') ?? '', /unreadable/);
  assert.match(refusal([week(90, 'Gemini Models')], 'claude-x') ?? '', /says nothing/);
  assert.equal(refusal([week(null)], 'm'), null); // a limit that is switched off is no limit
});

test('shouldRefuseWhenTheFiveHourWindowIsEmptyEvenIfTheWeekIsFull', () => {
  const five: Window = { scope: 'all models', window: 'five-hour', left: 0, resets: 'Dec 22, 6:50pm' };
  assert.match(refusal([week(90), five], 'm') ?? '', /five-hour 0% left, resets Dec 22/);
});

test('shouldFitWhenWhatIsLeftCoversTheWorstCaseAndTheReserve', () => {
  // 12 attempts × 2% assumed = 24%; 50 - 24 = 26 >= 20
  assert.equal(shortfall({ tool: 'claude', model: 'm' }, [week(50)], [], 12), null);
  assert.match(shortfall({ tool: 'claude', model: 'm' }, [week(43, 'all models', 'Dec 26, 6pm')], [], 12) ?? '', /43% left; up to 12 attempts × 2\.00% \(assumed\) = 24%, reserve 20%, resets Dec 26, 6pm/);
});

test('shouldPreferTheMeasuredCostOverTheAssumptionWhenThereIsHistory', () => {
  assert.equal(shortfall({ tool: 'claude', model: 'm' }, [week(30)], [cost(0.5)], 12), null); // 6% measured: 30 - 6 >= 20
  assert.match(shortfall({ tool: 'claude', model: 'm' }, [week(30)], [cost(1.5)], 12) ?? '', /\(measured\)/);
});

test('shouldNeverBlockOnAToolWithNothingToReadAndAlwaysBlockOnOneThatCannotBeRead', () => {
  assert.equal(shortfall({ tool: 'opencode', model: 'm' }, 'free', [], 12), null);
  assert.match(shortfall({ tool: 'claude', model: 'm' }, null, [], 12) ?? '', /unreadable/);
  assert.match(shortfall({ tool: 'claude', model: 'm' }, undefined, [], 12) ?? '', /unreadable/);
});

test('shouldBlockOnlyTheRolesWhoseEveryToolIsShort', () => {
  const roles = { builder: [{ tool: 'agy', model: 'gemini-4' }, { tool: 'opencode', model: 'o' }], judge: [{ tool: 'agy', model: 'gemini-4' }] };
  const out = forecast(roles, { agy: [week(0, 'Gemini Models')], opencode: 'free' }, [], 12);
  assert.equal(out.length, 1); // the builder falls back to the free tool; the judge has nothing else
  assert.match(out[0]!, /^judge: no tool fits the quota\n {2}agy gemini-4: Gemini Models weekly 0% left/);
});

test('shouldExplainWhyAndPointToQuotaWhenTheRunDoesNotFit', async () => {
  const deps = { read: async () => [week(25, 'all models', 'Dec 26, 6pm')], costs: [], reserve: 20 };
  const msg = await fits(deps, { definer: [{ tool: 'claude', model: 'm' }] }, 12);
  assert.match(msg ?? '', /Not approved: .* keep your 20% reserve\.\ndefiner: no tool fits the quota\n.*25% left.*resets Dec 26, 6pm\nSee factory quota\./s);
  assert.equal(await fits({ ...deps, read: async () => [week(90)] }, { definer: [{ tool: 'claude', model: 'm' }] }, 12), null);
});

test('shouldTreatAReadingThatThrowsAsUnreadableWhenForecasting', async () => {
  const msg = await fits({ read: async () => { throw new Error('boom'); }, costs: [], reserve: 20 }, { definer: [{ tool: 'claude', model: 'm' }] }, 12);
  assert.match(msg ?? '', /unreadable/);
});

test('shouldKeepTheAssumptionWhileOnlyAFewAttemptsAreMeasuredSoARoundedZeroDoesNotUnlockEverything', () => {
  assert.match(shortfall({ tool: 'claude', model: 'm' }, [week(40)], [cost(0, 2)], 12) ?? '', /\(assumed\)/); // 2 attempts at 0% would say 0 and fit; the assumed 2% × 12 = 24 leaves 16 < 20
});

test('shouldNotLetAnEmptyScopeCoverEveryModelOrLetControlCharactersIntoTheMessage', () => {
  assert.equal(refusal([week(0, '')], 'claude-x'), 'quota says nothing about claude-x');
  assert.doesNotMatch(refusal([week(5, 'all models', 'Dec 26\u001b[2J')], 'm') ?? '', /\u001b/);
});

test('shouldCoverEveryModelNamedInAGroupScopeButNotOthers', () => {
  const group = week(50, 'Claude and GPT models');
  assert.equal(refusal([group], 'gpt-5'), null);
  assert.equal(refusal([group], 'claude-opus'), null);
  assert.match(refusal([group], 'gemini-4') ?? '', /says nothing/); // "and" and "models" name nothing
});
