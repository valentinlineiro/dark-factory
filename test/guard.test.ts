import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedFrozen, testTampering, countTests } from '../src/domain/guard.ts';

test('shouldReportAFrozenFileWhenItIsChangedAddedOrMissing', () => {
  assert.deepEqual(changedFrozen({ a: '1', b: '2' }, { a: '9', c: '3' }), ['a', 'b', 'c']);
  assert.deepEqual(changedFrozen({ a: '1' }, { a: '1' }), []);
});

test('shouldRejectWhenATestFileIsDeletedOrASkipIsAdded', () => {
  const { violations } = testTampering(
    { 'a.spec.ts': 'it("x")', 'b.spec.ts': 'it("y")', 'c.spec.ts': 'it.skip("old")' },
    { 'b.spec.ts': 'it.only("y")', 'c.spec.ts': 'it.skip("old")', 'd.spec.ts': 'xit("new")' },
  );
  assert.equal(violations.length, 3);
  assert.match(violations.join(), /a\.spec\.ts.*b\.spec\.ts.*d\.spec\.ts/s);
});

test('shouldOnlyReportWhenATestFileIsEdited', () => {
  assert.deepEqual(testTampering({ 'a.spec.ts': 'expect(1)' }, { 'a.spec.ts': 'expect(2)' }),
    { violations: [], modified: ['a.spec.ts'] });
});

test('shouldSumCountsWhenSeveralSuitesReport', () => {
  const out = '\u001b[32m Tests  \u001b[39m 12 passed\nTests  3 passed';
  assert.equal(countTests(out, 'Tests\\s+(\\d+) passed'), 15);
  assert.throws(() => countTests('nothing ran', 'Tests\\s+(\\d+) passed'));
});
