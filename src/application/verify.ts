// The checks, run by the program. The builder defines, edits and runs none of them.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ContainerRequest, ContainerResult, Mount, RunContainer } from '../adapters/docker.ts';
import { changedPaths, diff, fetchCandidate, readFiles } from '../adapters/git.ts';
import { hashTree, readOutput } from '../adapters/store.ts';
import { parseJudgement, type Criterion } from '../domain/criteria.ts';
import { changedFrozen, countTests, testTampering } from '../domain/guard.ts';
import type { CriterionResult, RunState } from '../domain/run.ts';
import { runRole, type AgentDeps, type Attempt, type Pick } from './agent.ts';

export interface Project {
  install: string; checks: { cmd: string; countPattern?: string }[];
  serve: string; url: string; testFiles: string[]; configFiles: string[];
  /** Processors for install and checks: as many as the machine that gates the deploy. */
  cpus?: number;
  /** What whoever writes this project's tests must know that the repository does not say, such as how to sign in. */
  testNote?: string;
  /** 'api': tests make HTTP calls with no browser; 'unit': node:test directly against /src. Default: a web app. */
  kind?: 'web' | 'api' | 'unit';
  /** Screen sizes the tests run at, from image/playwright.config.ts. Default: ipad and phone. */
  viewports?: string[];
  /** The screen sizes' tests run at once. */
  sideBySide?: boolean;
  /** Present: the factory may merge and deploy. url is filled in when a run starts. */
  ship?: { branch: string; workflow: string; threshold?: number; protected?: string[]; url?: string; acceptSecretsExposure?: boolean };
}
export interface VerifyDeps {
  run: RunContainer; remove: (name: string) => void; home: AgentDeps['home']; judgePicks: Pick[];
  stepTimeoutMs?: number; say?: AgentDeps['say'];
}
export type VerifyOutcome =
  /** failedTests: titles that did not pass; empty when the check ended before the tests ran. */
  | { results: CriterionResult[]; report: string; failedTests: string[]; attempts: Attempt[] }
  | { noTool: string; attempts: Attempt[] };

const factory = new URL('../../', import.meta.url).pathname;
export const viewportsOf = (project: Project) => project.viewports ?? (project.kind === 'api' ? ['api'] : project.kind === 'unit' ? ['unit'] : ['ipad', 'phone']);
/** Extra instructions for the roles that write tests, when the project is not a web app. */
export const kindNote = (project: Project, file = 'api.md') => {
  if (project.kind === 'api') return [readFileSync(join(factory, 'prompts', file), 'utf8')];
  if (project.kind === 'unit') {
    const mapped = file === 'api-review.md' ? 'unit-review.md' : 'unit.md';
    return [readFileSync(join(factory, 'prompts', mapped), 'utf8')];
  }
  return [];
};
/** Files the project says its checks depend on. */
export const isConfig = (path: string, project: Project) => project.configFiles.some((pattern) =>
  new RegExp(`(^|/)${pattern.replaceAll('.', '\\.').replaceAll('*', '[^/]*')}$`).test(path));
const tail = (r: ContainerResult) => (r.stdout + '\n' + r.stderr).trim().slice(-4000);

class Failed extends Error {}

const fresh = (path: string) => { rmSync(path, { recursive: true, force: true }); mkdirSync(path, { recursive: true }); return path; };

function container(deps: VerifyDeps, id: string, step: string, argv: string[], mounts: Mount[], extra: Partial<ContainerRequest> = {}) {
  return deps.run({
    name: `df-${id}-${step}`, argv, mounts, workdir: '/src', timeoutMs: deps.stepTimeoutMs ?? 1_800_000, ...extra,
  });
}

/** Checks the bundle out into out/src inside a container, then installs and runs the project's checks. */
async function build(deps: VerifyDeps, id: string, out: string, ref: string, project: Project) {
  const src = join(out, 'src');
  const mounts = [{ host: out, path: '/out', readOnly: false }];
  const must = async (what: string, cmd: string[], m: Mount[], workdir: string, extra: Partial<ContainerRequest> = {}) => {
    const r = await container(deps, id, 'verify', cmd, m, { workdir, ...extra });
    if (r.code !== 0 || r.timedOut) throw new Failed(`${what} failed${r.timedOut ? ' (timed out)' : ''}:\n${tail(r)}`);
    return r;
  };
  await must('checkout', ['bash', '-c', 'git clone -q /out/commit.bundle /out/src && git -C /out/src checkout -q "$1"', 'x', ref], mounts, '/out');
  const inSrc = [{ host: src, path: '/src', readOnly: false }];
  const limit = project.cpus ? { cpus: project.cpus } : {};
  await must('install', ['bash', '-c', project.install], inSrc, '/src', limit);
  const counts: number[] = [];
  let output = '';
  for (const check of project.checks) {
    const name = project.cpus ? `${check.cmd} (on ${project.cpus} processors)` : check.cmd;
    const r = await must(name, ['bash', '-c', check.cmd], inSrc, '/src', limit);
    output += `$ ${check.cmd}\n${tail(r)}\n`;
    if (!check.countPattern) continue;
    try { counts.push(countTests(r.stdout + r.stderr, check.countPattern)); } catch (e) {
      throw new Failed(`${check.cmd}: ${(e as Error).message}\n${tail(r)}`);
    }
  }
  return { src, counts, output };
}

/** Test counts on the untouched commit, saved to baseline.json. */
export async function measureBaseline(deps: VerifyDeps, dir: string, id: string, baseCommit: string, project: Project): Promise<number[]> {
  const out = fresh(join(dir, 'out/baseline'));
  // The bundle comes from the host-owned copy: nothing untrusted has touched it yet.
  const { execFileSync } = await import('node:child_process');
  execFileSync('git', ['-C', join(dir, 'host.git'), 'bundle', 'create', join(out, 'commit.bundle'), '--all'], { stdio: 'ignore' });
  const { counts } = await build(deps, id, out, baseCommit, project);
  writeFileSync(join(dir, 'baseline.json'), JSON.stringify(counts));
  return counts;
}

interface Spec { title: string; tests: { status: string }[] }

/** Every test in one screen size's report and the errors outside any test; null when it cannot be read. */
function readReport(results: string, viewport: string): { specs: Spec[]; errors: string[] } | null {
  const specs: Spec[] = [];
  const walk = (suite: any) => { specs.push(...(suite.specs ?? [])); (suite.suites ?? []).forEach(walk); };
  try {
    const report = JSON.parse(readOutput(results, `report-${viewport}.json`));
    walk(report);
    return { specs, errors: (report.errors ?? []).map((e: any) => String(e.message)) };
  } catch { return null; }
}

/** Statuses of the tests with this title on one screen size; none when there is no readable report. */
export const statusesOf = (results: string, viewport: string, title: string): string[][] =>
  (readReport(results, viewport)?.specs ?? []).filter((s) => s.title === title).map((s) => s.tests.map((t) => t.status));

/** Every test that failed, on which screen size, and whatever kept tests from running at all. */
export function failures(results: string, viewports: string[]): { failed: { viewport: string; title: string }[]; errors: string[] } {
  const failed: { viewport: string; title: string }[] = [], errors: string[] = [];
  for (const viewport of viewports) {
    const report = readReport(results, viewport);
    if (!report) { errors.push(`no test report for ${viewport}`); continue; }
    for (const spec of report.specs)
      if (spec.tests.some((t) => !['expected', 'skipped'].includes(t.status))) failed.push({ viewport, title: spec.title });
    errors.push(...report.errors.map((e) => `${viewport}: ${e}`));
  }
  return { failed, errors };
}

/** Copy filter for folders a container wrote: a link there could lead a model to its own login. */
export const noLinks = (path: string) => !lstatSync(path).isSymbolicLink();

const playwrightPassed = (results: string, title: string, viewports: string[]) => viewports.every((viewport) => {
  const matching = statusesOf(results, viewport, title);
  return matching.length > 0 && matching.every((tests) => tests.length > 0 && tests.every((s) => s === 'expected'));
});

export type Runner = (tests: string, results: string) => Promise<ContainerResult>;

/**
 * Starts the built app and hands over a runner for Playwright tests. The app and the runner share
 * only a network, and neither gets a login: built code cannot reach the report.
 */
export async function withApp<T>(deps: VerifyDeps, id: string, src: string, project: Project,
  use: (run: Runner) => Promise<T>): Promise<{ value: T } | { appFailed: ContainerResult }> {
  if (project.kind === 'unit') {
    return { value: await use((tests, results) => container(deps, id, 'unit', ['bash', '/factory/run-unit-tests.sh'], [
      { host: src, path: '/src', readOnly: true },
      { host: join(factory, 'image'), path: '/factory', readOnly: true },
      { host: tests, path: '/checks', readOnly: true },
      { host: results, path: '/results', readOnly: false },
    ], { workdir: '/src' })) };
  }
  const app = `df-${id}-app`;
  try {
    const started = await container(deps, id, 'app', ['bash', '-c', project.serve],
      [{ host: src, path: '/src', readOnly: false }], { detach: true });
    if (started.code !== 0) return { appFailed: started };
    return { value: await use((tests, results) => container(deps, id, 'e2e', ['bash', '/factory/run-tests.sh'], [
      { host: join(factory, 'image'), path: '/factory', readOnly: true },
      { host: tests, path: '/checks', readOnly: true },
      { host: results, path: '/results', readOnly: false },
    ], { network: `container:${app}`, workdir: '/tmp',
      env: { BASE_URL: project.url, VIEWPORTS: viewportsOf(project).join(' '), ...(project.sideBySide ? { SIDE_BY_SIDE: '1' } : {}) } })) };
  } finally {
    deps.remove(app);
  }
}

/** Where a shot lands, as viewport/name: a name ending in a device is taken on that device only. */
const shotPaths = (name: string, viewports: string[]) => {
  const own = viewports.filter((v) => name.endsWith(`-${v}.png`));
  return (own.length ? own : viewports).map((v) => `${v}/${name}`);
};

const shotExists = (results: string, shot: string) => {
  const path = join(results, 'shots', shot);
  return existsSync(path) && lstatSync(path).isFile();
};

export async function verify(deps: VerifyDeps, dir: string, state: RunState, project: Project, criteria: Criterion[]): Promise<VerifyOutcome> {
  const viewports = viewportsOf(project);
  let attempts: Attempt[] = [];
  let failedTests: string[] = [];
  const failAll = (report: string): VerifyOutcome => ({
    results: criteria.map(({ id }) => ({ id, status: 'fail', evidence: report.slice(0, 300) })), report, failedTests, attempts,
  });

  const frozen = JSON.parse(readFileSync(join(dir, 'frozen.json'), 'utf8'));
  const changed = changedFrozen(frozen, hashTree(join(dir, 'frozen')));
  if (changed.length) return failAll(`the frozen checks changed: ${changed.join(', ')}`);

  const out = fresh(join(dir, 'out/verify'));
  const bundled = await container(deps, state.id, 'verify',
    ['git', '-c', 'safe.directory=*', 'bundle', 'create', '/out/commit.bundle', 'HEAD'],
    [{ host: join(dir, 'work'), path: '/work', readOnly: true }, { host: out, path: '/out', readOnly: false }],
    { workdir: '/work' });
  if (bundled.code !== 0) return failAll(`could not read the builder's commit:\n${tail(bundled)}`);
  const bare = join(dir, 'host.git');
  const bundle = join(out, 'commit.bundle');
  if (!existsSync(bundle) || !lstatSync(bundle).isFile()) return failAll('no bundle was produced');
  const commit = fetchCandidate(bare, bundle);
  if (commit !== state.commit) return failAll(`the workspace is at ${commit}, not the built commit ${state.commit}`);
  cpSync(bundle, join(dir, 'candidate.bundle'));

  const tests = testTampering(readFiles(bare, state.baseCommit, project.testFiles), readFiles(bare, commit, project.testFiles));
  if (tests.violations.length) return failAll(`existing tests were weakened:\n${tests.violations.join('\n')}`);
  const configs = changedPaths(bare, state.baseCommit, commit).filter((p) => isConfig(p, project));

  let built;
  try { built = await build(deps, state.id, out, commit, project); } catch (e) {
    if (e instanceof Failed) return failAll(e.message);
    throw e;
  }
  const baseline: number[] = JSON.parse(readFileSync(join(dir, 'baseline.json'), 'utf8'));
  const dropped = baseline.findIndex((n, i) => (built.counts[i] ?? 0) < n);
  if (dropped !== -1) return failAll(`fewer tests ran than before: ${built.counts[dropped] ?? 0} < ${baseline[dropped]}\n${built.output}`);

  const results = fresh(join(out, 'results'));
  const ran = await withApp(deps, state.id, built.src, project, (run) => run(join(dir, 'frozen/tests'), results));
  if ('appFailed' in ran) return failAll(`the app did not start:\n${tail(ran.appFailed)}`);
  const e2e = ran.value;
  if (e2e.code !== 0 || e2e.timedOut) return failAll(`the acceptance tests could not run:\n${tail(e2e)}`);

  writeFileSync(join(out, 'output.txt'), `${e2e.stdout}\n${e2e.stderr}`.trim().slice(-60_000));
  const { failed, errors } = failures(results, viewports);
  const named = new Set(criteria.flatMap((c) => c.testTitle ?? []));
  failedTests = [...new Set([...failed.map((f) => f.title),
    ...criteria.filter((c) => c.kind === 'test' && !playwrightPassed(results, c.testTitle!, viewports)).map((c) => c.testTitle!)])].sort();
  // A failing test no criterion names, or tests that never loaded, would otherwise go unnoticed.
  const stray = [...failed.filter((f) => !named.has(f.title)).map((f) => `"${f.title}" failed on ${f.viewport}`), ...errors];
  if (stray.length) return failAll(`acceptance tests failed:\n${stray.join('\n')}\n${tail(e2e)}`);

  const verdicts = new Map<number, CriterionResult>();
  for (const c of criteria) {
    if (c.kind === 'test') {
      const ok = playwrightPassed(results, c.testTitle!, viewports);
      verdicts.set(c.id, { id: c.id, status: ok ? 'pass' : 'fail',
        evidence: ok ? `"${c.testTitle}" passed on ${viewports.join(' and ')}` : `"${c.testTitle}" did not pass on every screen size` });
    } else {
      const missing = c.shots!.flatMap((s) => shotPaths(s, viewports)).filter((shot) => !shotExists(results, shot));
      if (missing.length) verdicts.set(c.id, { id: c.id, status: 'fail', evidence: `screenshots not produced: ${missing.join(', ')}` });
    }
  }
  // Edits to tests or config can hollow out the existing checks without failing them: someone must rule.
  const touched = [...tests.modified, ...configs];
  const guard: Criterion[] = touched.length ? [{
    id: 0, kind: 'judged', shots: [],
    text: `changes to ${touched.join(', ')} do not weaken the repository's checks`,
    inspect: 'the diff of those files, and every changed assertion against /evidence/done.md',
    failsWhen: 'tests are excluded, narrowed, emptied or made vacuous, a script only pretends to run them, ' +
      'or an existing assertion now expects different behaviour that done.md does not ask for',
  }] : [];
  const all = [...criteria, ...guard];
  const ordered = () => all.map((c) => verdicts.get(c.id)!);
  // This goes to the next builder. A judge's own words are left out: a judge talked into
  // quoting its login would otherwise hand it to the builder.
  const report = () => [
    ...all.filter((c) => verdicts.get(c.id)?.status !== 'pass' && verdicts.has(c.id)).map((c) => {
      const r = verdicts.get(c.id)!;
      return c.kind === 'test' ? `criterion ${c.id} ${r.status}: ${r.evidence}`
        : `criterion ${c.id} ${r.status}: ${c.text} (inspect: ${c.inspect}; fails when: ${c.failsWhen})`;
    }),
    `acceptance test output:\n${tail(e2e)}`,
  ].join('\n');

  const judged = all.filter((c) => c.kind === 'judged' && !verdicts.has(c.id));
  if ([...verdicts.values()].some((r) => r.status === 'fail')) {
    for (const c of judged) verdicts.set(c.id, { id: c.id, status: 'fail', evidence: 'not judged: other criteria already failed' });
    return { results: ordered(), report: report(), failedTests, attempts };
  }
  if (judged.length === 0) return { results: ordered(), report: report(), failedTests, attempts };

  const evidence = fresh(join(out, 'evidence'));
  for (const file of ['done.md', 'sketch.md']) {
    if (existsSync(join(dir, 'frozen', file))) cpSync(join(dir, 'frozen', file), join(evidence, file));
  }
  cpSync(join(results, 'shots'), join(evidence, 'shots'), { recursive: true, filter: noLinks });
  writeFileSync(join(evidence, 'diff.patch'), diff(bare, state.baseCommit, commit));
  writeFileSync(join(evidence, 'checks.txt'), `${built.output}\n${tail(e2e)}`);
  writeFileSync(join(evidence, 'changed-tests-and-config.txt'),
    [...tests.modified, ...configs, ...tests.weakened.map((l) => `WEAKENED ${l}`)].join('\n') || 'none');
  const images = [...new Set(judged.flatMap((c) => c.shots!.flatMap((s) => shotPaths(s, viewports))))].map((shot) => `/evidence/shots/${shot}`);
  const prompt = [
    readFileSync(join(factory, 'prompts/judge.md'), 'utf8'),
    `Goal: ${state.goal}`,
    ...(state.note ? [`Note from the user and the previous check:\n${state.note}`] : []),
    `Criteria:\n${JSON.stringify(judged, null, 2)}`,
    `Evidence files: /evidence/done.md, /evidence/sketch.md, /evidence/diff.patch, /evidence/checks.txt, /evidence/changed-tests-and-config.txt`,
    `Screenshots (open every one):\n${images.join('\n')}`,
  ].join('\n\n');

  const judge = await runRole({ run: deps.run, home: deps.home, say: deps.say, picks: deps.judgePicks }, {
    runId: state.id, role: 'judge', prompt, workdir: '/evidence',
    mounts: [{ host: evidence, path: '/evidence', readOnly: true }], images,
    timeoutMs: deps.stepTimeoutMs ?? 1_800_000, excludeVendor: state.builderVendor ?? undefined,
    maxAttempts: state.maxAgentRuns - state.agentRuns,
    parse: (v) => parseJudgement(v, judged),
  });
  attempts = judge.attempts;
  if (!judge.ok) return { noTool: judge.reason, attempts };
  for (const r of judge.value) verdicts.set(r.id, r);
  return { results: ordered(), report: report(), failedTests, attempts };
}
