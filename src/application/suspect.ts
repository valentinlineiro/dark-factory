// A test that fails build after build may be the thing at fault. Before more builds are spent on it,
// the judge looks; a locked test it blames gets a proposed fix that only the user can apply.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { diff } from '../adapters/git.ts';
import { hashTree, readOutput } from '../adapters/store.ts';
import { bugError, parseCriteria, parseSuspects, type Criterion, type Suspect } from '../domain/criteria.ts';
import type { RunState } from '../domain/run.ts';
import { runRole, type Attempt } from './agent.ts';
import { failures, kindNote, noLinks, viewportsOf, withApp, type Project, type VerifyDeps } from './verify.ts';

const factory = new URL('../../', import.meta.url).pathname;
const fresh = (path: string) => { rmSync(path, { recursive: true, force: true }); mkdirSync(path, { recursive: true }); return path; };

/** Failing now, failing at the last check of an earlier commit, and not yet judged in this version. */
export function repeated(entries: any[], commit: string, failedTests: string[], version: string): string[] {
  const before: string[] = entries.filter((e) => e.kind === 'checks' && e.commit !== commit).at(-1)?.failedTests ?? [];
  const judged = new Set(entries.filter((e) => e.kind === 'suspect' && e.version === version).flatMap((e) => e.titles));
  return failedTests.filter((title) => before.includes(title) && !judged.has(title));
}

export async function suspect(deps: VerifyDeps, dir: string, state: RunState, titles: string[], project: Project):
  Promise<{ verdicts: Suspect[]; attempts: Attempt[] }> {
  const out = fresh(join(dir, 'out/suspect'));
  const view = fresh(join(out, 'view'));
  for (const file of readdirSync(join(dir, 'frozen'))) cpSync(join(dir, 'frozen', file), join(view, file), { recursive: true });
  const shots = join(dir, 'out/verify/results/shots');
  if (existsSync(shots)) cpSync(shots, join(view, 'shots'), { recursive: true, filter: noLinks });
  cpSync(join(dir, 'out/verify/output.txt'), join(view, 'output.txt'));
  writeFileSync(join(view, 'diff.patch'), diff(join(dir, 'host.git'), state.baseCommit, state.commit!));
  // The last rehearsal, so the judge does not blame a build for what today's code already did.
  const rehearsed: [string, string][] = [['rehearsal.md', 'findings.md'],
    ['out/rehearsal/view/output.txt', 'output.txt'], ['out/rehearsal/view/shots', 'shots']];
  for (const [from, to] of rehearsed)
    if (existsSync(join(dir, from))) cpSync(join(dir, from), join(view, 'today', to), { recursive: true, filter: noLinks });
  const listed = (folder: string) => viewportsOf(project).flatMap((v) => existsSync(join(view, folder, v))
    ? readdirSync(join(view, folder, v)).map((name) => `/view/${folder}/${v}/${name}`) : []);
  const images = listed('shots'), today = listed('today/shots');
  const judged = await runRole({ run: deps.run, home: deps.home, say: deps.say, picks: deps.judgePicks }, {
    runId: state.id, role: 'judge', workdir: '/view', mounts: [{ host: view, path: '/view', readOnly: true }],
    images: [...images, ...today],
    prompt: [readFileSync(join(factory, 'prompts/suspect.md'), 'utf8'), ...kindNote(project, 'api-review.md'), `Goal: ${state.goal}`,
      `Tests that failed two builds in a row:\n${JSON.stringify(titles, null, 2)}`,
      `Screenshots:\n${images.join('\n') || 'none'}`,
      ...(today.length ? [`Screenshots of today's code, before any build:\n${today.join('\n')}`] : [])].join('\n\n'),
    timeoutMs: deps.stepTimeoutMs ?? 1_800_000, excludeVendor: state.builderVendor ?? undefined,
    maxAttempts: state.maxAgentRuns - state.agentRuns, parse: (v) => parseSuspects(v, titles),
  });
  return { verdicts: judged.ok ? judged.value : [], attempts: judged.attempts };
}

/** The text of each test file the definer wrote. Attack tests are added later and do not count. */
export const testSources = (folder: string, files: string[]) =>
  files.filter((f) => f.startsWith('tests/') && !f.startsWith('tests/attack-')).map((f) => readOutput(folder, f));

/** The first test criterion whose title no file under tests/ quotes. */
export function missingTitle(folder: string, files: string[], criteria: Criterion[]): string | null {
  const sources = files.filter((f) => f.startsWith('tests/')).map((f) => readOutput(folder, f)).join('\n');
  return criteria.find((c) => c.kind === 'test' && ![`'`, `"`, '`'].some((q) => sources.includes(q + c.testTitle + q)))
    ?.testTitle ?? null;
}

const testsOnly = (hashes: Record<string, string>, tests: boolean) =>
  JSON.stringify(Object.entries(hashes).filter(([path]) => path.startsWith('tests/') === tests).sort());

export const changesTests = (dir: string, out: string) =>
  testsOnly(hashTree(out), true) !== testsOnly(hashTree(join(dir, 'frozen')), true);

/** An attack test records a defect the judge already ruled real: it is not argued away here. */
export const isAttack = (c: Criterion) => c.text.startsWith('Attack test: ');
const attackFiles = (hashes: Record<string, string>) =>
  JSON.stringify(Object.entries(hashes).filter(([path]) => path.startsWith('tests/attack-')).sort());

/** Why a proposed fix may not be locked. Only tests may differ from what the user approved. */
export function proposalError(dir: string, out: string): string | null {
  const proposed = hashTree(out);
  if (testsOnly(proposed, false) !== testsOnly(hashTree(join(dir, 'frozen')), false))
    return 'something outside tests/ changed: only the tests may change';
  if (attackFiles(proposed) !== attackFiles(hashTree(join(dir, 'frozen'))))
    return 'an attack test was changed, added or removed: leave tests/attack-* as they are';
  const criteria = parseCriteria(JSON.parse(readOutput(join(dir, 'frozen'), 'criteria.json')));
  const missing = missingTitle(out, Object.keys(proposed), criteria);
  if (missing !== null) return `no test titled "${missing}" in tests/`;
  const size = join(dir, 'size'); // runs made before sizing have none
  if (!existsSync(size) || readFileSync(size, 'utf8') !== 'bug') return null;
  return bugError(criteria.filter((c) => !isAttack(c)), testSources(out, Object.keys(proposed)));
}

/** Runs the locked and the proposed tests on today's code: a fix must not make a failing test pass there. */
export async function weakened(deps: VerifyDeps, dir: string, id: string, project: Project, out: string): Promise<string | null> {
  const onTodaysCode = async (name: string, tests: string) => {
    const results = fresh(join(dir, 'out/fixer', name));
    const ran = await withApp(deps, id, join(dir, 'out/baseline/src'), project, (run) => run(tests, results));
    return 'value' in ran && ran.value.code === 0 && !ran.value.timedOut ? failures(results, viewportsOf(project)) : null;
  };
  const before = await onTodaysCode('locked-results', join(dir, 'frozen/tests'));
  const after = await onTodaysCode('proposed-results', join(out, 'tests'));
  if (!before || !after) return 'the tests could not be run on today\'s code to check the proposal';
  // With nothing to compare against, any proposal would look harmless.
  if (before.errors.length) return `the locked tests did not run on today's code:\n${before.errors.join('\n')}`;
  if (after.errors.length) return `the proposed tests do not run:\n${after.errors.join('\n')}`;
  const stillFails = new Set(after.failed.map((f) => `${f.viewport} ${f.title}`));
  const lost = before.failed.find((f) => !stillFails.has(`${f.viewport} ${f.title}`));
  return lost ? `"${lost.title}" fails on today's code with the locked test but not with the proposal (${lost.viewport})` : null;
}

export const testsDiff = (dir: string): string =>
  spawnSync('diff', ['-ruNa', 'frozen/tests', 'fix/tests'] /* -a: nothing hides as "binary" */, { cwd: dir, encoding: 'utf8' }).stdout;
