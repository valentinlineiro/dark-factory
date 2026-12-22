import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, existsSync, readFileSync, cpSync, readdirSync, symlinkSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { proposalError, repeated, testsDiff } from '../src/application/suspect.ts';
import { createRun, approve, fixTest, drive, answer, verdict, shipNow, rollbackRun, reporter, stopRun, type Deps, type Settings } from '../src/application/steps.ts';
import { appendRecord, earnedAutonomy, readRecord, summary } from '../src/adapters/record.ts';
import type { Remote } from '../src/adapters/github.ts';
import { holder } from '../src/adapters/lock.ts';
import { roleContainers } from '../src/adapters/docker.ts';
import { standIn } from './support/factory.ts';
import { touches } from '../src/domain/touches.ts';
import { hashTree, loadState, saveState } from '../src/adapters/store.ts';
import type { ContainerRequest } from '../src/adapters/docker.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

function setup(over: { broken?: boolean; agentRuns?: number; crashVerifyOnce?: boolean; badBaseline?: boolean; title?: string;
  confidence?: number; unready?: boolean;
  /** What the reviewer of the tests finds, one entry per review; 'garbled' is an unusable answer. */
  reviews?: (string[] | 'garbled')[]; passesToday?: boolean;
  /** The test run on today's code: crashes, or leaves a link among its screenshots. */
  crashedRehearsal?: boolean; linkedShot?: boolean; hours?: number;
  /** What the judge says of a test that failed twice. */
  suspect?: 'test' | 'build' | 'garbled';
  /** What the definer proposes when asked to fix a test; killedFixing: the factory dies the first time. */
  fix?: 'good' | 'edits-done' | 'passes-today' | 'deletes'; killedFixing?: boolean;
  /** The locked tests do not load on today's code. */
  lockedBroken?: boolean;
  /** The size the definer answers, the test file it writes, and one it names like an attack test. */
  size?: string; spec?: string; plantsAttack?: boolean;
  /** The builder commits on its first this many runs only; noHead: its commit cannot be read. */
  commits?: number; noHead?: boolean; builderMinutes?: number; testNote?: string; unearned?: boolean; kind?: 'api' } = {}) {
  let kills = over.killedFixing ? 1 : 0;
  let reviews = 0;
  const ships = over.confidence !== undefined;
  const sent: string[] = [];
  let attackerRuns = 0;
  let builderRuns = 0;
  const root = mkdtempSync(join(tmpdir(), 'df-root-'));
  const real = new URL('..', import.meta.url).pathname;
  cpSync(join(real, 'prompts'), join(root, 'prompts'), { recursive: true });
  mkdirSync(join(root, 'projects'));
  writeFileSync(join(root, 'projects/app.json'), JSON.stringify({
    install: 'true', checks: [{ cmd: 'npm test' }], serve: 'serve', url: 'http://localhost:1', testFiles: ['.spec.ts'], configFiles: [],
    ...(over.testNote ? { testNote: over.testNote } : {}),
    ...(over.kind ? { kind: over.kind } : {}),
    ...(ships ? { ship: { branch: 'main', workflow: 'deploy.yml' } } : {}) }));
  const repo = join(root, 'app');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'a.txt'), 'base');
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'base');

  const calls: ContainerRequest[] = [];
  let crashes = over.crashVerifyOnce ? 1 : 0;
  const host = (req: ContainerRequest, path: string) => req.mounts.find((m) => m.path === path)!.host;
  const pick = (tool: 'claude' | 'opencode', vendor: string) => [{ tool, model: 'm', vendor }];
  const settings: Settings = {
    limits: { builds: 3, agentRuns: over.agentRuns ?? 12, hours: over.hours ?? 4, stepMinutes: 1,
      builderMinutes: over.builderMinutes },
    roles: { definer: pick('claude', 'anthropic'), builder: pick('claude', ships ? 'google' : 'anthropic'),
      judge: pick('opencode', 'openai'), attacker: pick('claude', 'anthropic') }, egress: [],
  };
  const said: string[] = [];
  const deps: Deps = {
    root, settings, remove: () => {}, say: (m) => { said.push(m); },
    checkShip: () => { if (over.unready) throw new Error('gh is not signed in'); return 'git@github.com:u/app.git'; },
    remote: (): Remote => {
      if (!ships) throw new Error('this project does not ship');
      const base = git(repo, 'rev-parse', 'main');
      return {
        head: () => sent.at(-1) ?? base,
        squash: () => 'squashed', revert: () => 'undone', reverts: () => false,
        push: (commit) => { sent.push(commit); }, deploy: () => 'success',
      };
    },
    home: () => ({ path: '/home-copy', dispose: () => {} }),
    async run(req) {
      calls.push(req);
      let stdout = '', code = 0;
      if (over.badBaseline && req.argv.join(' ').includes('npm test')) code = 1;
      if (req.name.endsWith('-definer') && req.mounts.some((m) => m.path === '/done' && m.host.includes('fixer'))) {
        if (kills-- > 0) throw new Error('factory killed');
        const done = host(req, '/done');
        const mark = { good: 'FIXED', 'edits-done': 'FIXED', 'passes-today': 'FIXED PASSES-TODAY', deletes: 'FIXED DELETES' }[over.fix ?? 'good'];
        writeFileSync(join(done, 'tests/a.spec.ts'), `// ${mark}\ntest('works', () => {})`);
        if (over.fix === 'edits-done') writeFileSync(join(done, 'done.md'), 'easier');
        stdout = '{"status":"defined"}';
      } else if (req.name.endsWith('-definer')) {
        if (over.hours !== undefined) await new Promise((r) => setTimeout(r, 5)); // so that some time is surely charged
        const done = host(req, '/done');
        mkdirSync(join(done, 'tests'), { recursive: true });
        if (!existsSync(join(done, 'done.md'))) writeFileSync(join(done, 'done.md'), '1. works');
        writeFileSync(join(done, 'sketch.md'), 'sketch');
        writeFileSync(join(done, 'criteria.json'), '[{"id":1,"kind":"test","text":"works","testTitle":"works"}]');
        writeFileSync(join(done, 'tests/a.spec.ts'), over.spec ?? `test('${over.title ?? 'works'}', () => {})`);
        if (over.plantsAttack) writeFileSync(join(done, 'tests/attack-more.spec.ts'), "test('more', f)");
        stdout = JSON.stringify({ status: 'defined', size: over.size ?? 'full' });
      } else if (req.name.endsWith('-judge') && req.workdir === '/view' && host(req, '/view').includes('suspect')) {
        stdout = over.suspect === 'garbled' ? 'no idea' : JSON.stringify({ tests: ['works', 'later'].map((title) =>
          ({ title, fault: over.suspect ?? 'build', why: 'SECRET-WHY' })) });
      } else if (req.name.endsWith('-judge') && req.workdir === '/view') {
        const found = over.reviews?.[Math.min(reviews++, over.reviews.length - 1)] ?? [];
        stdout = found === 'garbled' ? 'no idea' : JSON.stringify({ defects: found });
      } else if (req.name.endsWith('-attacker')) {
        attackerRuns++;
        stdout = req.argv.join(' ').includes('Round 1: write the attack tests.')
          ? JSON.stringify({ tests: [{ file: 'x.spec.ts', title: 'later', code: "test('later', () => {})" }] })
          : JSON.stringify({ confidence: over.confidence, unchecked: [], concerns: ['page two untried'] });
      } else if (req.name.endsWith('-builder')) {
        const work = host(req, '/src');
        if (builderRuns++ < (over.commits ?? Infinity)) {
          appendFileSync(join(work, 'a.txt'), `build ${calls.length}\n`);
          git(work, 'commit', '-qam', 'build');
        }
        stdout = '{"status":"built"}';
      } else if (req.name.endsWith('-head')) {
        stdout = over.noHead ? '' : git(host(req, '/src'), 'rev-parse', 'HEAD');
      } else if (req.argv.includes('bundle')) {
        if (crashes-- > 0) throw new Error('factory killed');
        git(host(req, '/work'), 'bundle', 'create', join(host(req, '/out'), 'commit.bundle'), 'HEAD');
      } else if (req.name.endsWith('-e2e')) {
        const rehearsal = host(req, '/results').includes('rehearsal'); // today's code lacks the new behaviour
        const results = host(req, '/results'), spec = join(host(req, '/checks'), 'a.spec.ts');
        const tests = existsSync(spec) ? readFileSync(spec, 'utf8') : '';
        const today = results.includes('fixer'); // the guard on a proposed fix, run on today's code
        const status = (today ? !tests.includes('PASSES-TODAY') : rehearsal ? !over.passesToday
          : over.broken && !tests.includes('FIXED') && !results.includes('attack')) ? 'unexpected' : 'expected';
        const titles = tests.includes('DELETES') ? ['works'] : ['works', 'later'];
        if (rehearsal && over.crashedRehearsal) return { code: 3, stdout: '', stderr: 'app never answered', ms: 1, timedOut: false };
        if (rehearsal && over.linkedShot) {
          const shots = join(host(req, '/results'), 'shots/ipad');
          mkdirSync(shots, { recursive: true });
          writeFileSync(join(shots, 'real.png'), 'png');
          symlinkSync('/home/agent/login', join(shots, 'login.png'));
        }
        if (over.lockedBroken && results.includes('locked-results'))
          for (const p of ['ipad', 'phone'])
            writeFileSync(join(results, `report-${p}.json`), JSON.stringify({ suites: [], errors: [{ message: 'SyntaxError' }] }));
        else for (const p of ['ipad', 'phone'])
          writeFileSync(join(host(req, '/results'), `report-${p}.json`),
            JSON.stringify({ suites: [{ specs: titles.map((title) => ({ title, tests: [{ status }] })) }] }));
      }
      return { code, stdout, stderr: '', ms: 1, timedOut: false };
    },
  };
  const logged = (dir: string) => readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const branches = () => git(repo, 'branch', '--list', 'factory/*');
  if (ships && !over.unearned) earnedRecord(root, 'app');
  return { root, repo, deps, calls, logged, branches, said, sent };
}
const create = (s: ReturnType<typeof setup>) => createRun(s.deps, s.repo, 'make it work', 'app');

test('shouldReachPreviewWhenFakeAgentsBuildAPassingChange', async () => {
  const s = setup();
  const dir = await create(s);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).phase, 'preview');
  assert.equal(git(s.repo, 'rev-parse', `factory/${loadState(dir).id}`), loadState(dir).commit);
  assert.equal(git(s.repo, 'branch', '--show-current'), 'main');
  verdict(s.deps, dir, 'yes');
  assert.equal(s.logged(dir).at(-1).verdict, 'yes');
});

test('shouldHideTheAcceptanceTestsFromTheBuilder', async () => {
  const s = setup();
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  const builder = s.calls.find((c) => c.name.endsWith('-builder'))!;
  assert.equal(existsSync(join(builder.mounts.find((m) => m.path === '/done')!.host, 'tests')), false);
  assert.equal(builder.mounts.find((m) => m.path === '/done')!.readOnly, true);
});

test('shouldNeverReportSuccessWhenTheBuildIsBroken', async () => {
  const s = setup({ broken: true });
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  const state = loadState(dir);
  assert.equal(state.phase, 'escalated');
  assert.equal(state.builds, 3);
  assert.equal(s.branches(), '');
  assert.match(readFileSync(join(dir, 'escalation.md'), 'utf8'), /make it work[\s\S]*3 builds failed/);
});

test('shouldAskForApprovalAgainWhenDoneWasEdited', async () => {
  const s = setup();
  const dir = await create(s);
  writeFileSync(join(dir, 'done/done.md'), '1. works differently');
  await approve(s.deps, dir);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(existsSync(join(dir, 'frozen')), false);
  assert.equal(readFileSync(join(dir, 'done/done.md'), 'utf8'), 'Size: full\n\n1. works differently');
  await approve(s.deps, dir);
  assert.equal(loadState(dir).phase, 'building');
});

test('shouldResumeWithTheSameCountsWhenKilledBetweenSteps', async () => {
  const s = setup({ crashVerifyOnce: true });
  const dir = await create(s);
  await approve(s.deps, dir);
  await assert.rejects(drive(s.deps, dir), /killed/);
  const before = loadState(dir);
  assert.equal(before.phase, 'verifying');
  assert.deepEqual([before.builds, before.agentRuns], [1, 3]); // definer, test review, builder
  await drive(s.deps, dir);
  assert.deepEqual([loadState(dir).builds, loadState(dir).agentRuns, loadState(dir).phase], [1, 3, 'preview']);
});

test('shouldEscalateWhenTheRunLimitIsReachedAndContinueWhenItIsRaised', async () => {
  const s = setup({ agentRuns: 1 });
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).escalation?.kind, 'limit');
  await answer(s.deps, dir, 'go on', { addRuns: 2 });
  assert.equal(loadState(dir).phase, 'preview');
});

test('shouldRefuseVerdictWhenThereIsNoPreview', async () => {
  const s = setup();
  const dir = await create(s);
  assert.throws(() => verdict(s.deps, dir, 'yes'), /preview/);
});

test('shouldLeaveNoRunToContinueWhenTheBaselineFails', async () => {
  const s = setup({ badBaseline: true });
  await assert.rejects(create(s), /npm test failed/);
  const [id] = readdirSync(join(s.root, 'runs'));
  assert.equal(existsSync(join(s.root, 'runs', id, 'state.json')), false);
  assert.equal(s.calls.some((c) => c.name.endsWith('-definer')), false);
});

test('shouldServeThePreviewInAContainerNotOnTheHost', async () => {
  const s = setup();
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  const message = s.said.find((m) => m.startsWith('Preview ready'))!;
  assert.match(message, /docker run --rm -it -p 127\.0\.0\.1:1:1 /);
  assert.match(message, /dark-factory:latest bash -c 'serve'/);
  assert.doesNotMatch(message, /worktree add|&& serve/);
});

test('shouldRejectDoneWhenACriterionNamesATestThatDoesNotExist', async () => {
  const s = setup({ title: 'another title' });
  const dir = await create(s);
  assert.equal(loadState(dir).phase, 'escalated');
  assert.match(loadState(dir).escalation!.question, /no test titled "works"/);
});

test('shouldTellTheDefinerTheProjectIsAnApiOnlyWhenItIs', async () => {
  const s = setup({ kind: 'api' });
  await create(s);
  assert.match(prompts(s, 'definer')[0], /This project is an API, not a web app/);
  assert.doesNotMatch(prompts(setup(), 'definer')[0] ?? '', /an API, not a web app/);
});

test('shouldTellTheRehearsalJudgeNotToExpectScreenshotsOfAnApi', async () => {
  const asked = async (over: Parameters<typeof setup>[0]) => {
    const s = setup(over);
    await create(s);
    return prompts(s, 'judge').join('\n');
  };
  assert.match(await asked({ kind: 'api' }), /Do not report\na missing screenshot|Do not report a missing screenshot/);
  assert.doesNotMatch(await asked({}), /Do not report\na missing screenshot|Do not report a missing screenshot/);
});

const prompts = (s: ReturnType<typeof setup>, role: string) =>
  s.calls.filter((c) => c.name.endsWith(`-${role}`)).map((c) => c.argv.join(' '));

test('shouldGiveTheDefinerTheProjectsTestNoteWhenItHasOne', async () => {
  const s = setup({ testNote: 'Sign in at /login first.' });
  await create(s);
  assert.match(prompts(s, 'definer')[0], /About this project's tests:\nSign in at \/login first\./);
  assert.doesNotMatch(prompts(setup(), 'definer')[0] ?? '', /About this project/);
});

test('shouldSendTheTestsBackToTheDefinerWhenTheRehearsalFindsFaults', async () => {
  const s = setup({ reviews: [['shot x shows no pressed key'], []] });
  const dir = await create(s);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(prompts(s, 'definer').length, 2);
  assert.match(prompts(s, 'definer')[1], /shot x shows no pressed key/);
  assert.match(readFileSync(join(dir, 'rehearsal.md'), 'utf8'), /1 of 1 tests fail/);
});

test('shouldStopSendingBackAfterTwiceAndShowTheFaultsAtApproval', async () => {
  const s = setup({ reviews: [['waits for a removed element']] });
  const dir = await create(s);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(prompts(s, 'definer').length, 3);
  assert.match(s.said.at(-1)!, /waits for a removed element/);
});

test('shouldSendBackTestsThatAllPassOnTodaysCode', async () => {
  const s = setup({ passesToday: true });
  const dir = await create(s);
  assert.match(prompts(s, 'definer')[1], /every test already passes/);
  assert.match(s.said.at(-1)!, /Passing already: criteria 1/);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
});

test('shouldSayTheTestsWereNotCheckedWhenNoReviewerCanRun', async () => {
  const s = setup({ reviews: ['garbled'] });
  const dir = await create(s);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(prompts(s, 'definer').length, 1);
  assert.match(s.said.at(-1)!, /not checked/);
});

test('shouldKeepLinkedScreenshotsAwayFromTheReviewerOfTheTests', async () => {
  const s = setup({ linkedShot: true });
  const dir = await create(s);
  const reviewer = prompts(s, 'judge')[0];
  assert.match(reviewer, /shots\/ipad\/real\.png/);
  assert.doesNotMatch(reviewer, /login\.png/);
  assert.deepEqual(readdirSync(join(dir, 'out/rehearsal/view/shots/ipad')), ['real.png']);
});

test('shouldSayTheTestsWereNotCheckedWhenTheyCouldNotRunOnTodaysCode', async () => {
  const s = setup({ crashedRehearsal: true });
  await create(s);
  assert.equal(prompts(s, 'judge').length, 0);
  assert.match(s.said.at(-1)!, /not checked: the tests could not run/);
  assert.doesNotMatch(s.said.at(-1)!, /tests fail/);
});

test('shouldNotStartAReviewerOfTheTestsWhenTheTimeLimitIsSpent', async () => {
  const s = setup({ hours: 1e-9 });
  await create(s);
  assert.equal(prompts(s, 'judge').length, 0);
  assert.match(s.said.at(-1)!, /not checked: the time limit/);
});

test('shouldRedefineWithTheUsersWordsWhenSentBackBeforeApproval', async () => {
  const s = setup();
  const dir = await create(s);
  const done = readFileSync(join(dir, 'done/done.md'), 'utf8');
  await answer(s.deps, dir, 'also on phone', {});
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(prompts(s, 'definer').length, 2);
  assert.match(prompts(s, 'definer')[1], /The user says: also on phone/);
  assert.doesNotMatch(prompts(s, 'definer')[1], /edited \/done\/done\.md/);
  assert.equal(readFileSync(join(dir, 'done/done.md'), 'utf8'), done);
  assert.equal(touches(s.logged(dir), false).total, 1);
});

test('shouldKeepTheUsersEditWhenTheyAlsoSendBack', async () => {
  const s = setup();
  const dir = await create(s);
  writeFileSync(join(dir, 'done/done.md'), '1. works differently');
  await answer(s.deps, dir, 'also on phone', {});
  assert.match(prompts(s, 'definer')[1], /The user says: also on phone[\s\S]*edited \/done\/done\.md/);
  assert.match(readFileSync(join(dir, 'done/done.md'), 'utf8'), /works differently/);
});

test('shouldRefuseLimitsRulingsAndBlankTextWhenSentBackBeforeApproval', async () => {
  const s = setup();
  const dir = await create(s);
  for (const options of [{ addRuns: 1 }, { addHours: 1 }, { rulings: { 1: 'pass' as const } }])
    await assert.rejects(answer(s.deps, dir, 'x', options), /before approval/);
  await assert.rejects(answer(s.deps, dir, '  ', {}), /write something/);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(prompts(s, 'definer').length, 1);
  await answer(s.deps, dir, 'x', { redefine: true });
  assert.equal(prompts(s, 'definer').length, 2);
});

test('shouldAskForMoreRunsWhenSentBackWithNoneLeft', async () => {
  const s = setup({ agentRuns: 2 });
  const dir = await create(s);
  await answer(s.deps, dir, 'also on phone', {});
  assert.equal(loadState(dir).escalation?.kind, 'limit');
  await answer(s.deps, dir, 'go on', { addRuns: 4 });
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.match(prompts(s, 'definer')[1], /also on phone/);
});

const suspectCalls = (s: ReturnType<typeof setup>) =>
  s.calls.filter((c) => c.name.endsWith('-judge') && c.mounts.some((m) => m.host.includes('suspect')));
const builtThrough = async (over: Parameters<typeof setup>[0]) => {
  const s = setup(over);
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  return { s, dir };
};

const suspectView = (s: ReturnType<typeof setup>) => suspectCalls(s)[0].mounts.find((m) => m.path === '/view')!.host;

test('shouldShowTheJudgeTheRehearsalWhenATestFailsTwice', async () => {
  const { s } = await builtThrough({ broken: true, linkedShot: true, reviews: [['waits for a removed element']] });
  const today = join(suspectView(s), 'today');
  assert.match(readFileSync(join(today, 'findings.md'), 'utf8'), /waits for a removed element/);
  assert.equal(existsSync(join(today, 'output.txt')), true);
  assert.deepEqual(readdirSync(join(today, 'shots/ipad')), ['real.png']);
  const asked = suspectCalls(s)[0].argv.join(' ');
  assert.match(asked, /today's code[\s\S]*\/view\/today\/shots\/ipad\/real\.png/);
  assert.doesNotMatch(asked, /login\.png/);
  assert.ok(prompts(s, 'builder').every((p) => !p.includes('waits for a removed element')));
});

test('shouldStillAskTheJudgeWhenTheRunHasNoRehearsal', async () => {
  const s = setup({ broken: true });
  const dir = await create(s);
  rmSync(join(dir, 'rehearsal.md'));
  rmSync(join(dir, 'out/rehearsal'), { recursive: true });
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(suspectCalls(s).length, 1);
  assert.equal(existsSync(join(suspectView(s), 'today')), false);
  assert.doesNotMatch(suspectCalls(s)[0].argv.join(' '), /\/view\/today\/shots\//);
});

test('shouldStopBuildingWhenTheJudgeBlamesARepeatedlyFailingTest', async () => {
  const { s, dir } = await builtThrough({ broken: true, suspect: 'test' });
  assert.equal(loadState(dir).builds, 2);
  assert.equal(prompts(s, 'builder').length, 2);
  assert.notEqual(loadState(dir).phase, 'preview');
  assert.ok(s.logged(dir).some((l) => l.kind === 'suspect'));
});

test('shouldGoOnBuildingWhenTheJudgeBlamesTheBuild', async () => {
  const { s, dir } = await builtThrough({ broken: true });
  assert.deepEqual([loadState(dir).builds, loadState(dir).escalation?.kind], [3, 'builds']);
  assert.equal(suspectCalls(s).length, 1);
});

test('shouldGoOnBuildingWhenTheJudgeCannotAnswer', async () => {
  const { dir } = await builtThrough({ broken: true, suspect: 'garbled' });
  assert.deepEqual([loadState(dir).builds, loadState(dir).escalation?.kind], [3, 'builds']);
});

test('shouldKeepTheJudgesReasonFromTheBuilder', async () => {
  const { s } = await builtThrough({ broken: true });
  assert.ok(prompts(s, 'builder').every((p) => !p.includes('SECRET-WHY')));
});

test('shouldNotCountOneCommitCheckedTwiceAsTwoFailures', () => {
  const entries = [{ kind: 'checks', commit: 'c1', failedTests: ['works'] }];
  assert.deepEqual(repeated(entries, 'c1', ['works'], 'v1'), []);
  assert.deepEqual(repeated(entries, 'c2', ['works', 'new'], 'v1'), ['works']);
  assert.deepEqual(repeated([...entries, { kind: 'checks', commit: 'c2', failedTests: [] }], 'c3', ['works'], 'v1'), []);
  const judged = [...entries, { kind: 'suspect', version: 'v1', titles: ['works'] }];
  assert.deepEqual(repeated(judged, 'c2', ['works'], 'v1'), []);
  assert.deepEqual(repeated(judged, 'c2', ['works'], 'v2'), ['works']);
});

const locked = (dir: string) => readFileSync(join(dir, 'frozen/tests/a.spec.ts'), 'utf8');

test('shouldRecheckTheSameBuildWithoutBuildingWhenAFixIsApproved', async () => {
  const { s, dir } = await builtThrough({ broken: true, suspect: 'test' });
  assert.equal(loadState(dir).escalation?.kind, 'faulty-test');
  assert.doesNotMatch(locked(dir), /FIXED/);
  assert.match(readFileSync(join(dir, 'test-fix.diff'), 'utf8'), /FIXED/);
  assert.match(readFileSync(join(dir, 'escalation.md'), 'utf8'), /SECRET-WHY[\s\S]*FIXED[\s\S]*factory approve/);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).phase, 'preview');
  assert.equal(prompts(s, 'builder').length, 2);
});

for (const [name, fix] of [['shouldRefuseAFixThatTouchesTheDefinitionOfDone', 'edits-done'],
  ['shouldRefuseAFixThatPassesOnTodaysCode', 'passes-today'], ['shouldRefuseAFixThatRemovesAFailingTest', 'deletes']] as const) {
  test(name, async () => {
    const { s, dir } = await builtThrough({ broken: true, suspect: 'test', fix });
    assert.equal(loadState(dir).escalation?.kind, 'fix-refused');
    assert.doesNotMatch(locked(dir), /FIXED/);
    await assert.rejects(approve(s.deps, dir), /nothing to approve/);
  });
}

test('shouldBuildAgainWhenTheUserRejectsAFix', async () => {
  const { s, dir } = await builtThrough({ broken: true, suspect: 'test' });
  await answer(s.deps, dir, 'the test is right', {});
  assert.equal(prompts(s, 'builder').length, 3);
  assert.match(prompts(s, 'builder')[2], /the test is right/);
  assert.ok(!prompts(s, 'builder')[2].includes('SECRET-WHY'));
  assert.doesNotMatch(locked(dir), /FIXED/);
});

test('shouldStartAFixByHandWhenTheUserAsks', async () => {
  const { s, dir } = await builtThrough({ broken: true });
  await fixTest(s.deps, dir, 'the shot is taken too late');
  assert.equal(loadState(dir).escalation?.kind, 'faulty-test');
  assert.match(readFileSync(join(dir, 'escalation.md'), 'utf8'), /too late/);
});

test('shouldRefuseAFixByHandWhenThereIsNoBuild', async () => {
  const s = setup();
  const dir = await create(s);
  await assert.rejects(fixTest(s.deps, dir, 'x'), /'suspect' while awaiting-approval/);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
});

test('shouldResumeDraftingWhenKilledWhileFixing', async () => {
  const s = setup({ broken: true, suspect: 'test', killedFixing: true });
  const dir = await create(s);
  await approve(s.deps, dir);
  await assert.rejects(drive(s.deps, dir), /killed/);
  assert.equal(loadState(dir).phase, 'fixing');
  await drive(s.deps, dir);
  assert.equal(loadState(dir).escalation?.kind, 'faulty-test');
});

test('shouldStillAttackBeforeShippingWhenAFixWasApproved', async () => {
  const { s, dir } = await builtThrough({ broken: true, suspect: 'test', confidence: 92 });
  await approve(s.deps, dir);
  assert.deepEqual(s.sent, []);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).phase, 'shipped');
  assert.ok(s.calls.some((c) => c.name.endsWith('-attacker')));
});

test('shouldRefuseAFixWhenTheLockedTestsCannotRunOnTodaysCode', async () => {
  const { dir } = await builtThrough({ broken: true, suspect: 'test', lockedBroken: true });
  assert.equal(loadState(dir).escalation?.kind, 'fix-refused');
  assert.match(loadState(dir).escalation!.question, /locked tests did not run/);
});

test('shouldNotSuspectATestThatAnAttackProved', async () => {
  const s = setup({ broken: true, suspect: 'test' });
  const dir = await create(s);
  await approve(s.deps, dir);
  writeFileSync(join(dir, 'frozen/criteria.json'),
    '[{"id":1,"kind":"test","text":"Attack test: works","testTitle":"works"}]');
  writeFileSync(join(dir, 'frozen.json'), JSON.stringify(hashTree(join(dir, 'frozen'))));
  await drive(s.deps, dir);
  assert.deepEqual(s.logged(dir).find((l) => l.kind === 'suspect').titles, ['later']);
});

const proposal = (attack: string, extra?: Buffer) => {
  const dir = mkdtempSync(join(tmpdir(), 'df-fix-'));
  for (const [folder, body] of [['frozen', 'locked'], ['fix', attack]]) {
    mkdirSync(join(dir, folder, 'tests'), { recursive: true });
    writeFileSync(join(dir, folder, 'criteria.json'), '[{"id":1,"kind":"judged","text":"t","inspect":"i","failsWhen":"f","shots":["a.png"]}]');
    writeFileSync(join(dir, folder, 'tests/attack-1-a.spec.ts'), body);
  }
  if (extra) writeFileSync(join(dir, 'fix/tests/helper.ts'), extra);
  return dir;
};

test('shouldRefuseAFixThatTouchesAnAttackTest', () => {
  const same = proposal('locked');
  assert.equal(proposalError(same, join(same, 'fix')), null);
  const loosened = proposal('looser');
  assert.match(proposalError(loosened, join(loosened, 'fix'))!, /attack test/);
});

test('shouldShowEveryChangedLineEvenInAFileWithBinaryBytes', () => {
  const dir = proposal('locked', Buffer.from('export const limit = 999;\u0000\n'));
  assert.match(testsDiff(dir), /limit = 999/);
});

async function run(s: ReturnType<typeof setup>) {
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  return dir;
}

const earnedRecord = (root: string, project: string) => ['a', 'b', 'c'].forEach((run) => {
  const line = { run, project, goal: 'g', confidence: 85, threshold: 80, decidedBy: 'user' as const };
  appendRecord(root, { ...line, event: 'decision', commit: 'c', verdict: null });
  appendRecord(root, { ...line, event: 'verdict', commit: null, verdict: 'yes' });
});

test('shouldShipWithoutAskingWhenConfidenceIsHighEnough', async () => {
  const s = setup({ confidence: 92 });
  const dir = await create(s);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(loadState(dir).maxAgentRuns, 20);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).phase, 'shipped');
  assert.deepEqual(s.sent, ['squashed']);
  const lines = readRecord(s.root);
  const last = lines.filter((l) => l.run === loadState(dir).id);
  assert.equal(last.length, 1);
  assert.deepEqual([last[0].confidence, last[0].threshold, last[0].decidedBy, last[0].commit], [92, 80, 'factory', 'squashed']);
  verdict(s.deps, dir, 'no');
  assert.equal(summary(readRecord(s.root))['90-100'].no, 1);
});

test('shouldAskWithReasonsWhenConfidenceIsLow', async () => {
  const s = setup({ confidence: 40 });
  const dir = await run(s);
  assert.equal(loadState(dir).escalation?.kind, 'confidence');
  assert.deepEqual(s.sent, []);
  const asked = readFileSync(join(dir, 'escalation.md'), 'utf8');
  assert.match(asked, /40[\s\S]*page two untried/);
  assert.ok(asked.includes(`factory ship ${loadState(dir).id}`));
  assert.ok(s.said.some((m) => m.includes('docker run')), 'the change can be tried before deciding');
});

test('shouldRecordAnOverrideAsTheUsersDecision', async () => {
  const s = setup({ confidence: 40 });
  const dir = await run(s);
  await shipNow(s.deps, dir);
  assert.equal(loadState(dir).phase, 'shipped');
  assert.equal(readRecord(s.root).at(-1)!.decidedBy, 'user');
  await rollbackRun(s.deps, dir);
  assert.equal(loadState(dir).phase, 'reverted');
  assert.deepEqual(s.sent, ['squashed', 'undone']);
  assert.equal(summary(readRecord(s.root))['0-49'].rolledBack, 1);
});

test('shouldRefuseANewRunWhenTheShipPreconditionsFail', async () => {
  const s = setup({ confidence: 90, unready: true });
  await assert.rejects(create(s), /gh is not signed in/);
  assert.equal(existsSync(join(s.root, 'runs')), false);
});

test('shouldCountSilenceAsUnknownNotYes', () => {
  const line = { at: '', run: 'a', project: 'p', goal: 'g', event: 'decision' as const, confidence: 85, threshold: 80,
    decidedBy: 'factory' as const, commit: 'c', verdict: null };
  const bands = summary([line, { ...line, run: 'b', commit: null }]);
  assert.deepEqual(bands['80-89'], { yes: 0, no: 0, rolledBack: 0, unknown: 1 });
});

test('shouldLeaveANoteOnDiskWhenAChangeWasRolledBack', async () => {
  const s = setup({ confidence: 92 });
  const dir = await run(s);
  await rollbackRun(s.deps, dir);
  assert.match(readFileSync(join(dir, 'escalation.md'), 'utf8'), /Rolled back/);
});

const progress = (dir: string) => readFileSync(join(dir, 'progress.log'), 'utf8').trim().split('\n');

test('shouldReportStagesAndCheckResultsToTerminalAndProgressLog', async () => {
  const s = setup();
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  const lines = progress(dir);
  for (const line of lines) { assert.match(line, /^\d\d:\d\d  \S/); assert.ok(s.said.includes(line), line); }
  for (const expected of [/  verifying \(build 1, \d+ agent runs\)$/, /  builder started: claude m$/, /  builder finished \(0 min\)$/,
    /  tests rehearsed: On today's code/, /  checks: 1 of 1 criteria pass$/])
    assert.ok(lines.some((l) => expected.test(l)), `${expected}\n${lines.join('\n')}`);
});

test('shouldSayItIsStillWorkingWhenAStageRunsFiveMinutes', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup();
  const dir = await create(s);
  await approve(s.deps, dir);
  const run = s.deps.run;
  s.deps.run = (req) => {
    if (req.name.endsWith('-builder')) t.mock.timers.tick(10 * 60_000);
    return run(req);
  };
  await drive(s.deps, dir);
  const still = progress(dir).filter((l) => l.includes('still')).map((l) => l.slice(7));
  assert.deepEqual(still, ['still building (5 min)', 'still building (10 min)']);
  t.mock.timers.tick(60 * 60_000); // no stage is running: its timer is gone
  assert.equal(progress(dir).filter((l) => l.includes('still')).length, 2);
});

test('shouldRemoveControlCharactersWhenALineCarriesThem', async () => {
  const s = setup();
  const dir = await create(s);
  reporter(s.deps, dir)('red \u001b[31malert\r\nnext\u009b');
  assert.equal(progress(dir).at(-1)!.slice(7), 'red  [31malert  next');
});

test('shouldKeepRunningWhenTheProgressLogCannotBeWritten', async () => {
  const s = setup();
  const dir = await create(s);
  rmSync(join(dir, 'progress.log'), { force: true });
  mkdirSync(join(dir, 'progress.log'));
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).phase, 'preview');
});

function notified(over: Parameters<typeof setup>[0] = {}) {
  const s = setup(over);
  const popups: string[] = [];
  s.deps.notify = (m) => { popups.push(m); };
  return { ...s, popups };
}

test('shouldNotifyWithOnlyFixedWordsAndTheRunIdWhenARunStops', async () => {
  for (const [over, ending] of [[{}, 'has a preview ready'], [{ broken: true }, 'needs your answer'], [{ confidence: 90 }, 'shipped']] as const) {
    const s = notified(over);
    const dir = await create(s);
    const id = loadState(dir).id;
    assert.deepEqual(s.popups, [`Run ${id} needs your approval`]);
    await approve(s.deps, dir);
    await drive(s.deps, dir);
    assert.deepEqual(s.popups, [`Run ${id} needs your approval`, `Run ${id} ${ending}`]);
    if (ending !== 'shipped') continue;
    await rollbackRun(s.deps, dir);
    assert.equal(s.popups.at(-1), `Run ${id} was rolled back`);
  }
});

test('shouldNotifyWhenARunCrashes', async () => {
  const s = notified({ crashVerifyOnce: true });
  const dir = await create(s);
  await approve(s.deps, dir);
  await assert.rejects(drive(s.deps, dir), /killed/);
  assert.equal(s.popups.at(-1), `Run ${loadState(dir).id} stopped with an error`);
});

test('shouldNotNotifyWhenThereWasNothingToDo', async () => {
  const s = notified();
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  const before = s.popups.length;
  await drive(s.deps, dir);
  assert.equal(s.popups.length, before);
});

test('shouldReportThePushTheWaitAndTheResultWhenShipping', async () => {
  const s = setup({ confidence: 90 });
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  await rollbackRun(s.deps, dir);
  const lines = progress(dir).map((l) => l.slice(7));
  for (const expected of [/^pushing squashed$/, /^pushed; waiting for the deploy workflow$/, /^shipped$/, /^Rolled back because you asked\./])
    assert.ok(lines.some((l) => expected.test(l)), `${expected}\n${lines.join('\n')}`);
});

test('shouldRefuseAProcessorCountThatIsNotAWholeNumber', async () => {
  const s = setup();
  const file = join(s.root, 'projects/app.json');
  for (const cpus of [0, 1.5, '2']) {
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), cpus }));
    await assert.rejects(create(s), /cpus must be a whole number from 1/);
  }
});

test('shouldHoldTheRunWhileItIsBeingCreated', async () => {
  const s = setup();
  const run = s.deps.run;
  let held: number | null = null;
  s.deps.run = (req) => {
    if (req.name.endsWith('-definer')) held = holder(join(s.root, 'runs', req.name.slice(3, -8)));
    return run(req);
  };
  const dir = await create(s);
  assert.equal(held, process.pid);
  assert.equal(holder(dir), null);
});

const read = (dir: string, file: string) => readFileSync(join(dir, file), 'utf8');

test('shouldShowTheSizeWhenABugIsDefined', async () => {
  const dir = await create(setup({ size: 'bug' }));
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.ok(read(dir, 'done/done.md').startsWith('Size: small bug (one test)\n\n'));
  assert.equal(read(dir, 'size'), 'bug');
});

test('shouldRejectTheDefinitionWhenABugHasTwoTests', async () => {
  const dir = await create(setup({ size: 'bug', spec: "test('works', f); test('more', f)" }));
  assert.equal(loadState(dir).phase, 'escalated');
  assert.match(read(dir, 'escalation.md'), /exactly one test/);
});

test('shouldRejectTheDefinitionWhenTheSizeIsMissing', async () => {
  const dir = await create(setup({ size: '' }));
  assert.equal(loadState(dir).phase, 'escalated');
  assert.match(read(dir, 'escalation.md'), /must say size/);
});

test('shouldReplaceTheSizeLineTheDefinerWroteItself', async () => {
  const s = setup({ size: 'bug' });
  const run = s.deps.run;
  s.deps.run = async (req) => {
    if (req.name.endsWith('-definer'))
      writeFileSync(join(req.mounts.find((m) => m.path === '/done')!.host, 'done.md'), 'Size: bug (one criterion, one test)\n\n1. works');
    return run(req);
  };
  const dir = await create(s);
  assert.equal(read(dir, 'done/done.md'), 'Size: small bug (one test)\n\n1. works');
});

test('shouldShipAPreviewOnceTheProjectHasShippingSettings', async () => {
  const s = setup();
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).phase, 'preview');
  await assert.rejects(shipNow(s.deps, dir), /no shipping settings/);

  const file = join(s.deps.root, 'projects/app.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ship: { branch: 'main', workflow: 'deploy.yml' } }));
  const checkShip = s.deps.checkShip;
  s.deps.checkShip = () => { throw new Error('HEAD is not what origin has'); };
  await assert.rejects(shipNow(s.deps, dir), /origin has/);
  assert.equal(loadState(dir).phase, 'preview');

  s.deps.checkShip = checkShip;
  const base = loadState(dir).baseCommit;
  const sent: string[] = [];
  s.deps.remote = () => ({ head: () => sent.at(-1) ?? base, squash: () => 'squashed', revert: () => 'undone',
    reverts: () => false, push: (commit) => { sent.push(commit); }, deploy: () => 'success' });
  await shipNow(s.deps, dir);
  const state = loadState(dir);
  assert.equal(state.phase, 'shipped');
  assert.equal(state.decidedBy, 'user');
  assert.equal(state.threshold, 80);
  assert.deepEqual(sent, ['squashed']);
  assert.match(s.said.join('\n'), /never attacked/);
  assert.equal(readRecord(s.deps.root).at(-1)!.event, 'decision');
});

test('shouldKeepOneSizeLineWhenDoneIsRedefined', async () => {
  const s = setup({ size: 'bug' });
  const dir = await create(s);
  appendFileSync(join(dir, 'done/done.md'), '\nSize: full, this is a feature\nand quickly');
  await approve(s.deps, dir);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(read(dir, 'done/done.md').match(/^Size:/gm)!.length, 2); // the program's and the user's
  assert.match(read(dir, 'done/done.md'), /Size: full, this is a feature/);
  assert.match(read(dir, 'done/done.md'), /and quickly/);
});

test('shouldRefuseAFixWhenItGrowsABugPastOneTest', () => {
  const grown = (size: boolean, spec: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'df-bug-'));
    for (const [folder, body] of [['frozen', "test('works', f)"], ['fix', spec]]) {
      mkdirSync(join(dir, folder!, 'tests'), { recursive: true });
      writeFileSync(join(dir, folder!, 'criteria.json'), JSON.stringify([
        { id: 1, kind: 'test', text: 'works', testTitle: 'works' },
        { id: 2, kind: 'test', text: 'Attack test: later', testTitle: 'later' }]));
      writeFileSync(join(dir, folder!, 'tests/a.spec.ts'), body!);
      writeFileSync(join(dir, folder!, 'tests/attack-1-x.spec.ts'), "test('later', f)");
    }
    if (size) writeFileSync(join(dir, 'size'), 'bug');
    return proposalError(dir, join(dir, 'fix'));
  };
  assert.match(grown(true, "test('works', f); test('more', f)")!, /exactly one test/);
  assert.equal(grown(true, "test('works', g)"), null);
  assert.equal(grown(false, "test('works', f); test('more', f)"), null);
});

test('shouldRejectTheDefinitionWhenItNamesATestLikeAnAttackTest', async () => {
  const dir = await create(setup({ plantsAttack: true }));
  assert.equal(loadState(dir).phase, 'escalated');
  assert.match(read(dir, 'escalation.md'), /attack-\* are the factory/);
});

const stuckAfterOneCommit = async () => {
  const over = { broken: true, commits: 1, noHead: false };
  const s = setup(over);
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  return { over, s, dir };
};
const checks = (s: ReturnType<typeof setup>, dir: string) => s.logged(dir).filter((e) => e.kind === 'checks');

test('shouldNotRecheckAFailedCommitWhenTheBuilderAddsNothing', async () => {
  const { s, dir } = await stuckAfterOneCommit();
  assert.deepEqual([loadState(dir).phase, loadState(dir).builds], ['escalated', 3]);
  assert.equal(checks(s, dir).length, 1);
  const report = readFileSync(join(dir, 'report.txt'), 'utf8');
  assert.ok(loadState(dir).note!.startsWith(report));
  assert.match(loadState(dir).note!, /the builder made no new commit$/);
});

test('shouldCheckTheOldCommitWhenDoneWasRewrittenAndTheBuilderAddsNothing', async () => {
  const { over, s, dir } = await stuckAfterOneCommit();
  const { commit, builderVendor } = loadState(dir);
  over.broken = false;
  await answer(s.deps, dir, 'the test was wrong', { redefine: true });
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  const state = loadState(dir);
  assert.deepEqual([state.phase, state.commit, state.builderVendor, state.builds], ['preview', commit, builderVendor, 4]);
  assert.equal(checks(s, dir).length, 2);
});

test('shouldFailTheBuildWhenTheWorkspaceCommitCannotBeRead', async () => {
  const { over, s, dir } = await stuckAfterOneCommit();
  over.broken = false;
  over.noHead = true;
  await answer(s.deps, dir, 'the test was wrong', { redefine: true });
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).phase, 'escalated');
  assert.equal(checks(s, dir).length, 1);
});

test('shouldLogTheUsersRollbackWhenItFails', async () => {
  const s = setup({ confidence: 92 });
  const dir = await run(s);
  const remote = s.deps.remote;
  s.deps.remote = (d, state) => ({ ...remote(d, state), head: () => 'moved' });
  await rollbackRun(s.deps, dir);
  assert.equal(loadState(dir).phase, 'escalated');
  assert.equal(s.logged(dir).filter((e) => e.kind === 'rollback-asked').length, 1);
});

test('shouldGiveOnlyTheBuilderTheShorterLimitWhenOneIsSet', async () => {
  const { s } = await builtThrough({ builderMinutes: 0.5 });
  const limit = (role: string) => s.calls.find((c) => c.name.endsWith(`-${role}`))!.timeoutMs;
  assert.deepEqual([limit('builder'), limit('definer')], [30_000, 60_000]);
});

test('shouldGiveTheBuilderTheStepLimitWhenItHasNone', async () => {
  const { s } = await builtThrough({});
  assert.equal(s.calls.find((c) => c.name.endsWith('-builder'))!.timeoutMs, 60_000);
});

test('shouldSayHowToSendDoneBackWhenAskingForApproval', async () => {
  const s = setup();
  const dir = await create(s);
  assert.match(s.said.at(-1)!, new RegExp(`factory answer ${loadState(dir).id} "…"`));
});

const stoppable = (s: ReturnType<typeof setup>) => {
  const removed: string[] = [];
  s.deps.remove = (name) => { removed.push(name); };
  return removed;
};

test('shouldMarkTheRunStoppedAndRemoveItsContainersWhenStopped', async () => {
  const { s, dir } = await builtThrough({ broken: true });
  const removed = stoppable(s);
  assert.equal(existsSync(join(dir, 'escalation.md')), true);
  await stopRun(s.deps, dir);
  assert.equal(loadState(dir).phase, 'stopped');
  assert.deepEqual(removed, roleContainers(loadState(dir).id));
  assert.equal(existsSync(join(dir, 'escalation.md')), false);
});

test('shouldEndNothingWhenAStopIsRefused', async () => {
  const s = setup();
  const dir = await create(s);
  saveState(dir, { ...loadState(dir), phase: 'shipping' });
  const removed = stoppable(s), f = await standIn(dir);
  await assert.rejects(stopRun(s.deps, dir, f.cli), /factory ship/);
  assert.deepEqual([f.alive(), removed], [true, []]);
  f.child.kill('SIGKILL');
});

test('shouldEndARunThatHasNoStateYetWhenStopped', async () => {
  const s = setup();
  const dir = join(s.root, 'runs/new');
  mkdirSync(dir, { recursive: true });
  const f = await standIn(dir, { command: 'new' });
  await stopRun(s.deps, dir, f.cli);
  assert.equal(await f.ended, 'SIGTERM');
  assert.equal(existsSync(join(dir, 'state.json')), false);
});

test('shouldSayTheRunWasStoppedWhenAskedToRunIt', async () => {
  const s = setup();
  const dir = await create(s);
  await stopRun(s.deps, dir);
  s.said.length = 0;
  await drive(s.deps, dir);
  assert.match(s.said.join('\n'), /was stopped/);
  assert.doesNotMatch(s.said.join('\n'), /factory approve/);
});

test('shouldAskEvenAtHighConfidenceWhenTheRecordHasNoConfirmedShips', async () => {
  const s = setup({ confidence: 99, unearned: true });
  const dir = await run(s);
  assert.equal(loadState(dir).escalation?.kind, 'confidence');
  assert.deepEqual(s.sent, []);
});

test('shouldNotEarnAutonomyFromAShipThatWasRolledBackOrAnsweredNo', () => {
  const l = (run: string, event: 'decision' | 'rollback' | 'verdict', over = {}) => ({ at: '', run, project: 'p', goal: 'g',
    event, confidence: 90, threshold: 80, decidedBy: 'user' as const, commit: event === 'decision' ? 'c' : null, verdict: null, ...over });
  const yes = (run: string) => [l(run, 'decision'), l(run, 'verdict', { verdict: 'yes' })];
  const three = ['a', 'b', 'c'].flatMap(yes);
  assert.equal(earnedAutonomy(three, 'p', 80, 3), true);
  assert.equal(earnedAutonomy(three, 'other', 80, 3), false);
  assert.equal(earnedAutonomy(three.slice(0, 4), 'p', 80, 3), false);
  assert.equal(earnedAutonomy([...three, l('d', 'decision'), l('d', 'rollback')], 'p', 80, 3), false);
  assert.equal(earnedAutonomy([...three, ...[l('e', 'decision'), l('e', 'verdict', { verdict: 'no' })]], 'p', 80, 3), false);
  assert.equal(earnedAutonomy([...three, l('f', 'decision', { confidence: 50 }), l('f', 'rollback')], 'p', 80, 3), true);
});

test('shouldRunEveryAgentOnTheInternalNetworkThroughTheProxy', async () => {
  const s = setup();
  const dir = await create(s);
  assert.ok(s.calls.some((c) => c.name.endsWith('-definer')));
  for (const c of s.calls.filter((c) => /-(definer|builder|judge|attacker)$/.test(c.name))) {
    assert.equal(c.network, 'df-agents', c.name);
    assert.match(c.env?.HTTPS_PROXY ?? '', /^http:\/\/df-egress:3128$/, c.name);
  }
  assert.ok(dir);
});

test('shouldBringTheRepositoryToOriginBeforeTheRunStartsFromIt', async () => {
  const s = setup({ confidence: 90 });
  const calls: string[] = [];
  s.deps.sync = (repo, ship) => { calls.push(`${repo} ${ship.branch}`); writeFileSync(join(repo, 'later.txt'), 'x'); execFileSync('git', ['-C', repo, 'add', '-A']); execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'pulled']); };
  const before = git(s.repo, 'rev-parse', 'HEAD');
  const dir = await create(s);
  assert.deepEqual(calls, [`${s.repo} main`]);
  assert.notEqual(loadState(dir).baseCommit, before); // the run started from what sync brought, not from what was there
});

test('shouldStartNoRunWhenTheSyncRefuses', async () => {
  const s = setup({ confidence: 90 });
  s.deps.sync = () => { throw new Error('has uncommitted changes'); };
  await assert.rejects(create(s), /uncommitted changes/);
  assert.equal(existsSync(join(s.root, 'runs')) ? readdirSync(join(s.root, 'runs')).length : 0, 0);
});

test('shouldNotApproveARunWhoseQuotaWouldNotCoverItAndAskTheBudgetOfAttemptsItMayUse', async () => {
  const s = setup();
  const dir = await create(s);
  const asked: number[] = [];
  const blocked = { ...s.deps, quotaShort: async (n: number) => { asked.push(n); return 'Not approved: the quota would not cover this run'; } };
  await assert.rejects(approve(blocked, dir), /Not approved: the quota/);
  assert.equal(loadState(dir).phase, 'awaiting-approval'); // still waiting: nothing was frozen or approved
  assert.deepEqual(asked, [loadState(dir).maxAgentRuns - loadState(dir).agentRuns]);
  await approve({ ...s.deps, quotaShort: async () => null }, dir);
  assert.equal(loadState(dir).phase, 'building');
});
