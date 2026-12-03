import { test } from 'node:test';
import assert from 'node:assert/strict';
import { touches } from '../src/domain/touches.ts';

const ev = (type: string, more: object = {}) => ({ kind: 'event', event: { type, ...more } });
const sentBack = { kind: 'rehearsal', sentBack: true };

test('shouldNotCountAFactorySendBackWhenTheUserSendsBackToo', () => {
  const log = [sentBack, ev('defined'), ev('redefine', { note: 'The user says: x\n\nYour tests were run' }),
    { kind: 'rehearsal', sentBack: false }, ev('defined'), ev('approved'), ev('redefine', { note: 'The user says: Done' })];
  assert.deepEqual(touches(log, false), { total: 2, afterApproval: 1 });
});

test('shouldCountEveryUserActionWhenARunIsHandled', () => {
  const log = [ev('answered'), ev('redefine', { note: 'The user edited /done/done.md.' }), ev('approved'),
    ev('suspect', { fault: 'x' }), ev('fixApproved'), ev('forceShip'), ev('forceShip'), { kind: 'manual' }];
  assert.deepEqual(touches(log, true), { total: 9, afterApproval: 6 });
});

test('shouldCountNothingWhenTheFactoryActsAlone', () => {
  const log = [ev('defined'), ev('suspect', { fault: 'x', results: [] }), { kind: 'suspect' }, { kind: 'verdict' },
    ev('rolledBack', { reason: 'Rolled back because the deploy or smoke test failed.' })];
  assert.deepEqual(touches(log, false), { total: 0, afterApproval: null });
});

test('shouldCountARollbackOnceWhenTheUserAsksForIt', () => {
  const done = ev('rolledBack', { reason: 'Rolled back because you asked. The old code is on the branch again.' });
  assert.equal(touches([{ kind: 'rollback-asked' }, done], false).total, 1);
  assert.equal(touches([done], false).total, 1);
});

test('shouldCountAStopAsATouch', () => {
  assert.deepEqual(touches([ev('approved'), ev('stop')], false), { total: 2, afterApproval: 1 });
});
