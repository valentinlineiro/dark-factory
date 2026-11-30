import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, existsSync, readFileSync, cpSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRun, approve, drive, answer, verdict, type Deps, type Settings } from '../src/application/steps.ts';
import { loadState } from '../src/adapters/store.ts';
import type { ContainerRequest } from '../src/adapters/docker.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

function setup(over: { broken?: boolean; agentRuns?: number; crashVerifyOnce?: boolean; badBaseline?: boolean; title?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'df-root-'));
  const real = new URL('..', import.meta.url).pathname;
  cpSync(join(real, 'prompts'), join(root, 'prompts'), { recursive: true });
  mkdirSync(join(root, 'projects'));
  writeFileSync(join(root, 'projects/app.json'), JSON.stringify({
    install: 'true', checks: [{ cmd: 'npm test' }], serve: 'serve', url: 'http://localhost:1', testFiles: ['.spec.ts'], configFiles: [] }));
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
    limits: { builds: 3, agentRuns: over.agentRuns ?? 12, hours: 4, stepMinutes: 1 },
    roles: { definer: pick('claude', 'anthropic'), builder: pick('claude', 'anthropic'), judge: pick('opencode', 'openai') },
  };
  const said: string[] = [];
  const deps: Deps = {
    root, settings, remove: () => {}, say: (m) => { said.push(m); },
    home: () => ({ path: '/home-copy', dispose: () => {} }),
    async run(req) {
      calls.push(req);
      let stdout = '', code = 0;
      if (over.badBaseline && req.argv.join(' ').includes('npm test')) code = 1;
      if (req.name.endsWith('-definer')) {
        const done = host(req, '/done');
        mkdirSync(join(done, 'tests'), { recursive: true });
        if (!existsSync(join(done, 'done.md'))) writeFileSync(join(done, 'done.md'), '1. works');
        writeFileSync(join(done, 'sketch.md'), 'sketch');
        writeFileSync(join(done, 'criteria.json'), '[{"id":1,"kind":"test","text":"works","testTitle":"works"}]');
        writeFileSync(join(done, 'tests/a.spec.ts'), `test('${over.title ?? 'works'}', () => {})`);
        stdout = '{"status":"defined"}';
      } else if (req.name.endsWith('-builder')) {
        const work = host(req, '/src');
        appendFileSync(join(work, 'a.txt'), `build ${calls.length}\n`);
        git(work, 'commit', '-qam', 'build');
        stdout = '{"status":"built"}';
      } else if (req.name.endsWith('-head')) {
        stdout = git(host(req, '/src'), 'rev-parse', 'HEAD');
      } else if (req.argv.includes('bundle')) {
        if (crashes-- > 0) throw new Error('factory killed');
        git(host(req, '/work'), 'bundle', 'create', join(host(req, '/out'), 'commit.bundle'), 'HEAD');
      } else if (req.name.endsWith('-e2e')) {
        const status = over.broken ? 'unexpected' : 'expected';
        for (const p of ['ipad', 'phone'])
          writeFileSync(join(host(req, '/results'), `report-${p}.json`),
            JSON.stringify({ suites: [{ specs: [{ title: 'works', tests: [{ status }] }] }] }));
      }
      return { code, stdout, stderr: '', ms: 1, timedOut: false };
    },
  };
  const logged = (dir: string) => readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const branches = () => git(repo, 'branch', '--list', 'factory/*');
  return { root, repo, deps, calls, logged, branches, said };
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
  assert.equal(readFileSync(join(dir, 'done/done.md'), 'utf8'), '1. works differently');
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
  assert.deepEqual([before.builds, before.agentRuns], [1, 2]);
  await drive(s.deps, dir);
  assert.deepEqual([loadState(dir).builds, loadState(dir).agentRuns, loadState(dir).phase], [1, 2, 'preview']);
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
