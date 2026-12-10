import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, type Project, type VerifyDeps } from '../src/application/verify.ts';
import { bareClone } from '../src/adapters/git.ts';
import { hashTree } from '../src/adapters/store.ts';
import { newRun } from '../src/domain/run.ts';
import type { Criterion } from '../src/domain/criteria.ts';
import type { ContainerRequest } from '../src/adapters/docker.ts';
import type { Pick } from '../src/application/agent.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
const project: Project = {
  install: 'npm ci', checks: [{ cmd: 'npm test', countPattern: '(\\d+) passed' }],
  serve: 'npm start', url: 'http://localhost:4200', testFiles: ['.spec.ts'], configFiles: ['package.json'],
};
const criteria: Criterion[] = [
  { id: 1, kind: 'test', text: 'lights', testTitle: 'keys light' },
  { id: 2, kind: 'judged', text: 'hands', inspect: 'fingers', failsWhen: 'blobs', shots: ['hands.png'] },
];

function setup(over: { count?: string; title?: string; shot?: boolean; picks?: Pick[]; config?: boolean; judge?: string; only?: Criterion[];
  /** A test no criterion names that fails, a test file that does not load, and a link among the shots. */
  stray?: 'unexpected' | 'skipped'; loadError?: boolean; link?: boolean; cpus?: number; redCheck?: boolean; sideBySide?: boolean; viewports?: string[]; kind?: 'api' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'df-'));
  const source = join(dir, 'source'), work = join(dir, 'work');
  mkdirSync(source);
  git(source, 'init', '-q', '-b', 'main');
  writeFileSync(join(source, 'a.spec.ts'), 'test');
  git(source, 'add', '-A'); git(source, 'commit', '-qm', 'base');
  const base = git(source, 'rev-parse', 'HEAD');
  git(dir, 'clone', '-q', source, work);
  writeFileSync(join(work, 'feature.ts'), 'x');
  if (over.config) writeFileSync(join(work, 'package.json'), '{"scripts":{"test":"echo 999 passed"}}');
  git(work, 'add', '-A'); git(work, 'commit', '-qm', 'feature');
  bareClone(source, join(dir, 'host.git'));
  mkdirSync(join(dir, 'frozen/tests'), { recursive: true });
  writeFileSync(join(dir, 'frozen/done.md'), 'done');
  writeFileSync(join(dir, 'frozen.json'), JSON.stringify(hashTree(join(dir, 'frozen'))));
  writeFileSync(join(dir, 'baseline.json'), '[5]');

  const calls: ContainerRequest[] = [];
  const hostPath = (req: ContainerRequest, path: string) => req.mounts.find((m) => m.path === path)!.host;
  const deps: VerifyDeps = {
    remove: () => {},
    home: () => ({ path: '/home-copy', dispose: () => {} }),
    judgePicks: over.picks ?? [{ tool: 'opencode', model: 'm', vendor: 'openai' }],
    async run(req) {
      calls.push(req);
      let stdout = '';
      if (req.argv.includes('bundle')) git(work, 'bundle', 'create', join(hostPath(req, '/out'), 'commit.bundle'), 'HEAD');
      if (req.argv.join(' ').includes('npm test')) stdout = `${over.count ?? '6'} passed`;
      if (req.name.endsWith('-e2e')) {
        const results = hostPath(req, '/results');
        for (const p of ['ipad', 'phone']) {
          const specs = [{ title: over.title ?? 'keys light', tests: [{ projectName: p, status: 'expected' }] },
            ...(over.stray ? [{ title: 'burst timing', tests: [{ projectName: p, status: over.stray }] }] : [])];
          writeFileSync(join(results, `report-${p}.json`), JSON.stringify({ suites: [{ suites: [{ specs }] }],
            errors: over.loadError ? [{ message: 'SyntaxError in b.spec.ts' }] : [] }));
          mkdirSync(join(results, 'shots', p), { recursive: true });
          if (over.shot !== false)
            for (const name of ['hands.png', `hands-${p}.png`]) writeFileSync(join(results, 'shots', p, name), 'png');
          if (over.link) symlinkSync('/home/agent/login', join(results, 'shots', p, 'extra.png'));
        }
      }
      if (req.name.endsWith('-judge')) stdout = over.judge ?? '{"results":[{"id":2,"status":"pass","evidence":"fingers clear"}]}';
      const red = over.redCheck && req.argv.join(' ').includes('npm test');
      return { code: red ? 1 : 0, stdout, stderr: '', ms: 1, timedOut: false };
    },
  };
  const state = { ...newRun('r1', 'goal', source, base, { builds: 3, agentRuns: 12, hours: 4 }),
    phase: 'verifying' as const, commit: git(work, 'rev-parse', 'HEAD'), builderVendor: 'anthropic' };
  const go = async () => {
    const out = await verify(deps, dir, state, { ...project, cpus: over.cpus, sideBySide: over.sideBySide, viewports: over.viewports, kind: over.kind }, over.only ?? criteria);
    assert.ok('results' in out || 'noTool' in out);
    return out;
  };
  return { dir, calls, go };
}
const statuses = (o: Awaited<ReturnType<ReturnType<typeof setup>['go']>>) =>
  'results' in o ? o.results.map((r) => r.status) : o.noTool;

test('shouldPassWhenEveryCheckHolds', async () => {
  const s = setup();
  assert.deepEqual(statuses(await s.go()), ['pass', 'pass']);
});

test('shouldFailWithoutRunningTheAppWhenFrozenFilesChanged', async () => {
  const s = setup();
  writeFileSync(join(s.dir, 'frozen/done.md'), 'easier');
  assert.deepEqual(statuses(await s.go()), ['fail', 'fail']);
  assert.equal(s.calls.length, 0);
});

test('shouldFailWhenTheExecutedTestCountDrops', async () => {
  const s = setup({ count: '4' });
  assert.deepEqual(statuses(await s.go()), ['fail', 'fail']);
  assert.equal(s.calls.some((c) => c.name.endsWith('-e2e')), false);
});

test('shouldFailACriterionWhenItsTestTitleNeverRan', async () => {
  const s = setup({ title: 'something else' });
  assert.deepEqual(statuses(await s.go()), ['fail', 'fail']);
  assert.equal(s.calls.some((c) => c.name.endsWith('-judge')), false);
});

test('shouldFailACriterionWhenItsScreenshotIsMissing', async () => {
  assert.deepEqual(statuses(await setup({ shot: false }).go()), ['pass', 'fail']);
});

test('shouldGiveVerificationContainersNoLogin', async () => {
  const s = setup();
  await s.go();
  for (const c of s.calls.filter((c) => !c.name.endsWith('-judge')))
    assert.equal(c.mounts.some((m) => m.path === '/home/agent'), false, c.name);
  const judge = s.calls.find((c) => c.name.endsWith('-judge'))!;
  assert.ok(judge.mounts.filter((m) => m.path !== '/home/agent').every((m) => m.readOnly));
});

test('shouldKeepTheRunnersFilesOutOfTheAppContainer', async () => {
  const s = setup();
  await s.go();
  const app = s.calls.find((c) => c.name.endsWith('-app'))!, e2e = s.calls.find((c) => c.name.endsWith('-e2e'))!;
  assert.equal(e2e.network, `container:${app.name}`);
  assert.equal(app.mounts.some((m) => m.path === '/results' || m.path === '/checks'), false);
});

test('shouldReportNoToolWhenOnlyTheBuildersVendorIsAvailable', async () => {
  const s = setup({ picks: [{ tool: 'claude', model: 'm', vendor: 'anthropic' }] });
  assert.match(String(statuses(await s.go())), /anthropic/);
});

test('shouldHaveTheJudgeRuleOnConfigChangesWhenEveryCriterionIsATest', async () => {
  const only = [criteria[0]];
  const silent = await setup({ config: true, only, judge: '{"results":[]}' }).go();
  assert.ok('results' in silent);
  assert.deepEqual(silent.results.map((r) => [r.id, r.status]), [[1, 'pass'], [0, 'unsure']]);
  const caught = setup({ config: true, only, judge: '{"results":[{"id":0,"status":"fail","evidence":"fake test script"}]}' });
  assert.deepEqual(statuses(await caught.go()), ['pass', 'fail']);
  const noJudge = setup({ config: true, only, picks: [] });
  assert.ok('noTool' in (await noJudge.go()));
});

test('shouldNotPassTheJudgesWordsOnToTheBuilder', async () => {
  const out = await setup({ judge: '{"results":[{"id":2,"status":"fail","evidence":"SECRET-TOKEN-123"}]}' }).go();
  assert.ok('results' in out);
  assert.doesNotMatch(out.report, /SECRET-TOKEN-123/);
  assert.match(out.report, /criterion 2 fail: hands.*blobs/);
  assert.equal(out.results[1].evidence, 'SECRET-TOKEN-123');
});

test('shouldExpectADeviceNamedScreenshotOnlyFromThatDevice', async () => {
  const only: Criterion[] = [criteria[0], { ...criteria[1], shots: ['hands-ipad.png', 'hands-phone.png'] }];
  const s = setup({ only });
  assert.deepEqual(statuses(await s.go()), ['pass', 'pass']);
  const judge = s.calls.find((c) => c.name.endsWith('-judge'))!.argv.join('\n');
  assert.match(judge, /shots\/ipad\/hands-ipad\.png/);
  assert.doesNotMatch(judge, /shots\/ipad\/hands-phone\.png/);
});

test('shouldFailWhenADeviceNamedScreenshotIsMissing', async () => {
  const only: Criterion[] = [criteria[0], { ...criteria[1], shots: ['hands-phone.png'] }];
  assert.deepEqual(statuses(await setup({ only, shot: false }).go()), ['pass', 'fail']);
});

test('shouldFailWhenATestNoCriterionNamesFails', async () => {
  const out = await setup({ stray: 'unexpected' }).go();
  assert.deepEqual(statuses(out), ['fail', 'fail']);
  assert.match((out as { report: string }).report, /burst timing/);
  assert.deepEqual(statuses(await setup({ stray: 'skipped' }).go()), ['pass', 'pass']);
});

test('shouldFailWhenATestFileDoesNotLoad', async () => {
  const out = await setup({ loadError: true }).go();
  assert.deepEqual(statuses(out), ['fail', 'fail']);
  assert.match((out as { report: string }).report, /SyntaxError in b\.spec\.ts/);
});

test('shouldKeepLinkedScreenshotsAwayFromTheJudge', async () => {
  const s = setup({ link: true });
  await s.go();
  assert.deepEqual(readdirSync(join(s.dir, 'out/verify/evidence/shots/ipad')).sort(), ['hands-ipad.png', 'hands.png']);
});

test('shouldTellTheJudgeThatARewrittenExpectationWeakensTheChecks', async () => {
  const s = setup({ config: true });
  await s.go();
  const judge = s.calls.find((c) => c.name.endsWith('-judge'))!.argv.join('\n');
  assert.match(judge, /expects different behaviour that done\.md does not ask for/);
});

const failedTests = async (o: Parameters<typeof setup>[0]) => {
  const out = await setup(o).go();
  assert.ok('results' in out);
  return out.failedTests;
};

test('shouldNameTheTestsThatFailed', async () => {
  assert.deepEqual(await failedTests({ stray: 'unexpected' }), ['burst timing']);
  assert.deepEqual(await failedTests({ title: 'something else' }), ['keys light']);
  assert.deepEqual(await failedTests({}), []);
});

test('shouldNameNoTestWhenTheChecksFailedBeforeTheTests', async () => {
  assert.deepEqual(await failedTests({ count: '4' }), []);
});

test('shouldKeepTheTestOutputForALaterLook', async () => {
  const s = setup();
  await s.go();
  assert.equal(existsSync(join(s.dir, 'out/verify/output.txt')), true);
});

test('shouldRunInstallAndChecksOnTheProjectsNumberOfProcessorsWhenItSetsOne', async () => {
  const s = setup({ cpus: 2 });
  await s.go();
  const limited = s.calls.filter((c) => c.cpus !== undefined);
  assert.deepEqual(limited.map((c) => [c.argv.at(-1), c.cpus]), [['npm ci', 2], ['npm test', 2]]);
});

test('shouldSayHowManyProcessorsWhenALimitedCheckFails', async () => {
  const out = await setup({ cpus: 2, redCheck: true }).go();
  assert.ok('report' in out);
  assert.match(out.report, /npm test \(on 2 processors\)/);
});

test('shouldAskForBothScreensAtOnceOnlyWhenTheProjectSaysSo', async () => {
  const asked = async (over: Parameters<typeof setup>[0]) => {
    const s = setup(over);
    await s.go();
    return s.calls.find((c) => c.name.endsWith('-e2e'))!.env!.SIDE_BY_SIDE;
  };
  assert.deepEqual([await asked({}), await asked({ sideBySide: true })], [undefined, '1']);
});

test('shouldAskForTheScreenSizesTheProjectListsAndIpadAndPhoneOtherwise', async () => {
  const asked = async (over: Parameters<typeof setup>[0]) => {
    const s = setup(over);
    await s.go();
    return s.calls.find((c) => c.name.endsWith('-e2e'))!.env!.VIEWPORTS;
  };
  assert.deepEqual([await asked({}), await asked({ viewports: ['desktop'] })], ['ipad phone', 'desktop']);
});

test('shouldRunAnApiProjectsTestsOnceWithNoScreenSize', async () => {
  const s = setup({ kind: 'api', viewports: undefined });
  await s.go();
  assert.equal(s.calls.find((c) => c.name.endsWith('-e2e'))!.env!.VIEWPORTS, 'api');
});
