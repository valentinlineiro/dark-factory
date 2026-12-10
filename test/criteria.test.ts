import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCriteria, parseSize, bugError, extractJson, parseDefiner, parseBuilder, parseJudgement, InvalidOutput, type Criterion, parseSuspects } from '../src/domain/criteria.ts';

const judged: Criterion = { id: 2, kind: 'judged', text: 'two hands', inspect: 'fingers', failsWhen: 'blobs', shots: ['a.png'] };

test('shouldRejectCriteriaWhenTheListIsEmpty', () => {
  assert.throws(() => parseCriteria([]), InvalidOutput);
});

test('shouldAcceptOneTestAndOneJudgedCriterion', () => {
  const list = [{ id: 1, kind: 'test', text: 'keys light', testTitle: 'keys light up' }, judged];
  assert.deepEqual(parseCriteria(list), list);
});

test('shouldRejectAJudgedCriterionWhenFailConditionIsMissing', () => {
  assert.throws(() => parseCriteria([{ ...judged, failsWhen: undefined }]), InvalidOutput);
  assert.throws(() => parseCriteria([{ ...judged, shots: [] }]), InvalidOutput);
  assert.throws(() => parseCriteria([{ id: 1, kind: 'test', text: 'x' }]), InvalidOutput);
});

test('shouldRejectCriteriaWhenIdsRepeatOrShotNamesEscape', () => {
  assert.throws(() => parseCriteria([judged, judged]), InvalidOutput);
  assert.throws(() => parseCriteria([{ ...judged, shots: ['../x.png'] }]), InvalidOutput);
});

test('shouldTakeTheLastJsonObjectWhenProseSurroundsIt', () => {
  assert.deepEqual(extractJson('ok {"a":1} then {"status":"built"} bye'), { status: 'built' });
  assert.deepEqual(extractJson('x {"q":"a } { \\" b","n":{"m":1}} y'), { q: 'a } { " b', n: { m: 1 } });
  assert.deepEqual(extractJson('set {a, b} then {"ok":true} and {not json}'), { ok: true });
});

test('shouldThrowWhenThereIsNoJson', () => {
  assert.throws(() => extractJson('I did it! {'), InvalidOutput);
});

test('shouldParseDefinerAndBuilderStatuses', () => {
  assert.deepEqual(parseDefiner({ status: 'asked', question: 'which?' }), { status: 'asked', question: 'which?' });
  assert.deepEqual(parseBuilder({ status: 'blocked', reason: 'no' }), { status: 'blocked', reason: 'no' });
  assert.throws(() => parseDefiner({ status: 'asked' }), InvalidOutput);
  assert.throws(() => parseBuilder({ status: 'done' }), InvalidOutput);
});

test('shouldMarkUnsureWhenTheJudgeSkipsACriterion', () => {
  const other: Criterion = { ...judged, id: 3 };
  const out = parseJudgement({ results: [{ id: 2, status: 'pass', evidence: 'ok' }, { id: 9, status: 'pass', evidence: 'x' }] }, [judged, other]);
  assert.deepEqual(out.map((r) => [r.id, r.status]), [[2, 'pass'], [3, 'unsure']]);
});

test('shouldNotTrustAJudgeThatClaimsAUserRuling', () => {
  const [r] = parseJudgement({ results: [{ id: 2, status: 'pass', evidence: 'ok', ruledByUser: true }] }, [judged]);
  assert.equal(r.ruledByUser, undefined);
});

test('shouldTreatAnUnansweredTestAsUnsure', () => {
  const answer = { tests: [{ title: 'a', fault: 'test', why: 'shot too late' }, { title: 'b', fault: 'maybe' }] };
  assert.deepEqual(parseSuspects(answer, ['a', 'b', 'c']).map((v) => v.fault), ['test', 'unsure', 'unsure']);
  assert.throws(() => parseSuspects({}, ['a']), InvalidOutput);
});

const one: Criterion = { id: 1, kind: 'test', text: 'plays', testTitle: 'plays' };

test('shouldRequireASizeWhenTheDefinerDefines', () => {
  assert.equal(parseSize({ status: 'defined', size: 'bug' }), 'bug');
  assert.equal(parseSize({ status: 'defined', size: 'full' }), 'full');
  assert.throws(() => parseSize({ status: 'defined' }), InvalidOutput);
  assert.throws(() => parseSize({ status: 'defined', size: 'small' }), InvalidOutput);
});

test('shouldAcceptABugWhenThereIsOneCriterionAndOneTest', () => {
  const spec = `test.describe('d', () => {
    test.beforeEach(async () => {});
    test('plays', async () => { test.skip(false, 'why'); /a/.test('a'); });
  });`;
  assert.equal(bugError([one], [spec]), null);
  assert.equal(bugError([judged], ["test('shot', () => {})"]), null);
});

test('shouldRefuseABugWhenThereIsMoreThanOneCriterionOrTest', () => {
  assert.match(bugError([one, judged], ["test('plays', f)"])!, /one criterion/);
  assert.match(bugError([one], ["test('plays', f); test('other', f)"])!, /one test/);
  assert.match(bugError([one], ["test('plays', f)", "test.only('other', f)"])!, /one test/);
  assert.match(bugError([one], ["test('plays', f); test.skip('other', f)"])!, /one test/);
  assert.match(bugError([one], ['// nothing'])!, /one test/);
});

test('shouldRefuseABugWhenTheTestTitleIsGenerated', () => {
  assert.match(bugError([one], ['for (const t of ts) test(t, f)'])!, /written out/);
  assert.match(bugError([one], ['for (const t of ts) test(`plays ${t}`, f)'])!, /written out/);
  assert.match(bugError([one], ["for (const t of ts) test('plays ' + t, f)"])!, /written out/);
});

test('shouldRefuseAJudgedCriterionWhenTheProjectHasNothingToLookAt', () => {
  assert.throws(() => parseCriteria([judged], { judged: false }), /nothing to look at/);
  assert.equal(parseCriteria([{ id: 1, kind: 'test', text: 't', testTitle: 'x' }], { judged: false }).length, 1);
});
