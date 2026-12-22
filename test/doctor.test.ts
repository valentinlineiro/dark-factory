import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doctor, stamp, staleness } from '../src/application/doctor.ts';
import type { ContainerRequest, ContainerResult } from '../src/adapters/docker.ts';
import type { Pick } from '../src/application/agent.ts';

const pick = (model: string, tool: 'claude' | 'agy' = 'claude'): Pick => ({ tool, model, vendor: 'v' });
const roles = (builder: Pick[], judge: Pick[] = [pick('good')]) => ({ definer: [pick('good')], builder, judge, attacker: [pick('good')] });

function fake() {
  const asked: string[] = [];
  const run = async (req: ContainerRequest): Promise<ContainerResult> => {
    const model = req.argv[req.argv.indexOf('--model') + 1]!;
    asked.push(`${req.name} ${model}`);
    const bad = model === 'gone' ? { code: 1, stdout: 'Error: Model unavailable: gone' } : model === 'dumb' ? { stdout: 'hello' } : {};
    return { code: 0, stdout: '{"ok":true}', stderr: '', ms: 2000, timedOut: false, ...bad };
  };
  return { asked, deps: { run, home: () => ({ path: '/h', dispose: () => {} }) } };
}

test('shouldNameAModelThatWentAwayAndWarnWhenOnlyOneBuilderIsLeft', async () => {
  const f = fake();
  const { probes, problems } = await doctor(f.deps, roles([pick('gone'), pick('good', 'agy'), pick('dumb')]));
  assert.deepEqual(probes.filter((p) => p.role === 'builder').map((p) => [p.pick.model, p.ok]), [['gone', false], ['good', true], ['dumb', false]]);
  assert.match(probes.find((p) => p.pick.model === 'gone')!.reason, /Model unavailable/);
  assert.match(probes.find((p) => p.pick.model === 'dumb')!.reason, /unusable answer|unexpected/);
  assert.deepEqual(problems, ['builder: one tool left, no fallback']);
});

test('shouldSayNoRunCanProceedWhenARoleHasNoWorkingTool', async () => {
  const { problems } = await doctor(fake().deps, roles([pick('gone')]));
  assert.deepEqual(problems, ['builder: no tool works, so no run can get past it']);
});

test('shouldAskOnceWhenTheSameModelServesRolesWithTheSameAccess', async () => {
  const f = fake();
  await doctor(f.deps, roles([pick('good', 'agy')], [pick('good')]));
  // definer(write) and builder(write) differ by tool; judge and attacker (read) share claude/good
  assert.equal(f.asked.filter((a) => a.endsWith('good')).length, 3);
});

const tools = { definer: [], builder: [], judge: [], attacker: [] } as never;
const stamped = (over: object = {}, now = Date.parse('2026-12-10')) =>
  ({ ...stamp(tools, { probes: [], problems: [] }, now), ...over });

test('shouldStaySilentWhenTheLastDoctorWasRecentCleanAndForTheSameTools', () => {
  assert.equal(staleness(stamped(), tools, Date.parse('2026-12-12')), null);
});

test('shouldWarnWhenDoctorNeverRanWasOldFoundProblemsOrSawOtherTools', () => {
  const day = Date.parse('2026-12-10');
  assert.match(staleness(null, tools, day)!, /not asked yet/);
  assert.match(staleness(stamped(), tools, Date.parse('2026-12-20'))!, /last ran on 2026-12-10/);
  assert.match(staleness(stamped({ problems: ['builder: one tool left, no fallback'] }), tools, day)!, /one tool left/);
  assert.match(staleness(stamped({ roles: '{}' }), tools, day)!, /changed since/);
});

import { plainReason } from '../src/application/doctor.ts';

test('shouldSayInAFewWordsWhyAProbeFailedInsteadOfQuotingTheProvider', () => {
  assert.equal(plainReason('agy m: exit 3: error: Individual quota reached. Please upgrade. Resets in 18h19m25s. … {"status":"RESOURCE_EXHAUSTED","error_code":429}'), 'quota used up, resets in 18h19m');
  assert.equal(plainReason('claude m: exit 1: Not logged in · Please run /login'), 'not signed in (factory login <tool>)');
  assert.equal(plainReason('opencode: no key: set OPENAI_API_KEY'), 'not signed in (set its key)');
  assert.equal(plainReason('Error: Model unavailable: gone'), 'model not available');
  assert.equal(plainReason('unexpected answer'), 'answered, but not as asked');
  assert.equal(plainReason('x'.repeat(300)).length, 100);
});
