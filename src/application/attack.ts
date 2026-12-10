// Tries to break a change that passed its checks. The attacker only reads and writes tests; the
// program runs them where there is no login, and the judge rules on the ones that fail.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { changes, cloneAt, diff } from '../adapters/git.ts';
import { hashTree } from '../adapters/store.ts';
import { parseCriteria } from '../domain/criteria.ts';
import { addressedToReviewer } from '../domain/guard.ts';
import type { Event, RunState } from '../domain/run.ts';
import { parseAttack, parseConfidence, parseRulings, protectedChanges, type AttackTest, type Ruling } from '../domain/ship.ts';
import { runRole, type Attempt, type Pick } from './agent.ts';
import { isConfig, kindNote, statusesOf, viewportsOf, withApp, type Project, type VerifyDeps } from './verify.ts';

export type AttackDeps = VerifyDeps & { attackerPicks: Pick[] };
type Attacked = Extract<Event, { type: 'attacked' }>;
export type AttackOutcome = { event: Attacked; attempts: Attempt[] } | { noTool: string; attempts: Attempt[] };

const factory = new URL('../../', import.meta.url).pathname;
const fresh = (path: string) => { rmSync(path, { recursive: true, force: true }); mkdirSync(path, { recursive: true }); return path; };
const isTest = (path: string) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(path);

interface Result extends AttackTest { outcome: 'passed' | 'failed' | 'could not run'; output: string }

/** Each test on its own, so one that does not even load cannot take the others with it. */
async function execute(deps: AttackDeps, dir: string, id: string, project: Project, src: string, out: string, tests: AttackTest[]): Promise<Result[]> {
  const ran = await withApp(deps, id, src, project, async (run) => {
    const results: Result[] = [];
    for (const test of tests) {
      const own = fresh(join(out, 'tests', test.file));
      cpSync(join(dir, 'frozen/tests'), own, { recursive: true, filter: (path) => !isTest(path) });
      writeFileSync(join(own, test.file), test.code);
      const report = fresh(join(out, 'results', test.file));
      const r = await run(own, report);
      const sizes = r.code === 0 && !r.timedOut
        ? viewportsOf(project).map((v) => statusesOf(report, v, test.title).flat().filter((s) => s !== 'skipped')) : [];
      // A failure on either size counts. A pass needs both: half a run is not a pass.
      const outcome = sizes.flat().some((s) => s !== 'expected') ? 'failed'
        : sizes.length > 0 && sizes.every((s) => s.length > 0) ? 'passed' : 'could not run';
      results.push({ ...test, outcome, output: (r.stdout + '\n' + r.stderr).trim().slice(-3000) });
    }
    return results;
  });
  if ('value' in ran) return ran.value;
  return tests.map((test) => ({ ...test, outcome: 'could not run', output: 'the app did not start' }));
}

/** A proven attack test becomes a check for the rest of the run. */
function keep(dir: string, build: number, proven: Result[]): void {
  const path = join(dir, 'frozen/criteria.json');
  const criteria = parseCriteria(JSON.parse(readFileSync(path, 'utf8')));
  let id = Math.max(...criteria.map((c) => c.id));
  for (const test of proven) {
    writeFileSync(join(dir, 'frozen/tests', `attack-${build}-${test.file}`), test.code);
    if (criteria.some((c) => c.testTitle === test.title)) continue; // kept before a restart
    criteria.push({ id: ++id, kind: 'test', text: `Attack test: ${test.title}`, testTitle: test.title });
  }
  writeFileSync(path, JSON.stringify(criteria, null, 2));
  writeFileSync(join(dir, 'frozen.json'), JSON.stringify(hashTree(join(dir, 'frozen'))));
}

export async function attack(deps: AttackDeps, dir: string, state: RunState, project: Project, extraProtected: string[], secondOpinion = false): Promise<AttackOutcome> {
  const bare = join(dir, 'host.git');
  const changed = changes(bare, state.baseCommit, state.commit!);
  // Edited tests are the judge's call (criterion 0). Changed config always goes to the user.
  const guarded = [...new Set([
    ...protectedChanges(changed, extraProtected),
    ...changed.map((c) => c.path).filter((path) => isConfig(path, project)),
    // Text written for the judge or the attacker: not for them to rule on, so a person reads it.
    ...addressedToReviewer(diff(bare, state.baseCommit, state.commit!)).map((l) => `text for the reviewer, ${l}`),
  ])];
  const attempts: Attempt[] = [];
  const done = (over: Partial<Attacked>): AttackOutcome => ({
    attempts,
    event: { type: 'attacked', proven: null, protected: guarded, confidence: null, attacked: false, notes: '', earned: false, ...over },
  });
  // A read-only agent could follow a link out of its folder, to its own login.
  if (changed.some((c) => c.special))
    return done({ notes: 'Not attacked: the change adds a link or submodule.' });

  const out = fresh(join(dir, 'out/attack'));
  const view = fresh(join(out, 'view'));
  cloneAt(bare, state.commit!, join(view, 'repo'));
  for (const file of readdirSync(join(dir, 'frozen'))) cpSync(join(dir, 'frozen', file), join(view, file), { recursive: true });
  writeFileSync(join(view, 'diff.patch'), diff(bare, state.baseCommit, state.commit!));

  const ask = async <T>(role: 'attacker' | 'judge', prompt: string, parse: (v: unknown) => T, picks?: Pick[]) => {
    const result = await runRole({ run: deps.run, home: deps.home, say: deps.say, picks: picks ?? (role === 'judge' ? deps.judgePicks : deps.attackerPicks) }, {
      runId: state.id, role, workdir: '/view', mounts: [{ host: view, path: '/view', readOnly: true }], images: [],
      prompt: [readFileSync(join(factory, 'prompts', role === 'judge' ? 'ruling.md' : 'attacker.md'), 'utf8'),
        `Goal: ${state.goal}`, ...(role === 'attacker' ? kindNote(project) : []), prompt].join('\n\n'),
      timeoutMs: deps.stepTimeoutMs ?? 1_800_000, excludeVendor: state.builderVendor ?? undefined,
      maxAttempts: state.maxAgentRuns - state.agentRuns - attempts.length, parse,
    });
    attempts.push(...result.attempts);
    return result;
  };

  const proposed = await ask('attacker', 'Round 1: write the attack tests.', parseAttack);
  if (!proposed.ok) return { noTool: proposed.reason, attempts };

  const results = await execute(deps, dir, state.id, project, join(dir, 'out/verify/src'), out, proposed.value.tests);
  const failed = results.filter((r) => r.outcome === 'failed');

  let rulings: Record<string, Ruling> = {};
  if (failed.length) {
    const folder = fresh(join(view, 'failures'));
    for (const test of failed) {
      writeFileSync(join(folder, test.file), test.code);
      writeFileSync(join(folder, `${test.file}.output.txt`), test.output);
    }
    // The untouched commit, as measureBaseline left it: built and installed.
    const today = (await execute(deps, dir, state.id, project, join(dir, 'out/baseline/src'), join(out, 'today'), failed))
      .filter((t) => t.outcome === 'failed');
    for (const test of today) writeFileSync(join(folder, `${test.file}.today.txt`), test.output);
    const old = today.map((t) => t.file);
    const ruled = await ask('judge', [`Rule on these failing tests, in /view/failures: ${failed.map((t) => t.file).join(', ')}`,
      `Also failing on the code before this change: ${old.join(', ') || 'none'}`].join('\n'),
    (v) => parseRulings(v, failed.map((t) => t.file), old));
    if (!ruled.ok) return { noTool: ruled.reason, attempts };
    rulings = ruled.value;
  }
  const table = results.map((r) =>
    `${r.file} "${r.title}": ${r.outcome}${rulings[r.file] ? `, judged ${rulings[r.file]}` : ''}`).join('\n');
  const tests = `Attack tests:\n${table}`;
  const before = failed.filter((t) => rulings[t.file] === 'old').map((t) => t.file);
  if (before.length) deps.say?.(`wrong before this change too and not asked for, so not sent back: ${before.join(', ')}`);

  const real = failed.filter((t) => rulings[t.file] === 'real');
  if (real.length) {
    keep(dir, state.builds, real);
    const proven = real.map((t) =>
      `An attack on this change found a defect. This test must pass:\n--- ${t.file} ---\n${t.code}\n--- its output ---\n${t.output}`);
    return done({ attacked: true, proven: proven.join('\n\n'), notes: tests });
  }
  // A test the judge calls wrong is a broken test: surviving it proves nothing.
  const survived = results.some((r) => r.outcome === 'passed');
  if (!survived && !failed.some((t) => rulings[t.file] === 'unsure')) return done({ notes: tests });

  const rated = await ask('attacker', `Round 2: your tests have run.\n${table}\nGive your confidence.`, parseConfidence);
  if (!rated.ok) return { noTool: rated.reason, attempts };
  const { unchecked, concerns } = rated.value;
  let { confidence } = rated.value;
  const unsure = failed.some((t) => rulings[t.file] === 'unsure');
  // About to ship without a person: a second rater, from the judge's tools and fresh to the work, can only lower it.
  let second = '';
  if (secondOpinion && !unsure && confidence !== null && state.threshold !== null && confidence >= state.threshold) {
    const again = await ask('attacker', `Round 2: another reviewer wrote the tests and they have run.\n${table}\nGive your confidence.`,
      parseConfidence, deps.judgePicks);
    if (again.ok) { second = `Second opinion: ${again.value.confidence ?? 'none'} (first ${confidence}); the lower counts.`;
      confidence = again.value.confidence === null ? null : Math.min(confidence, again.value.confidence); }
    else { second = `Second opinion unavailable (${again.reason}), so no confidence is given.`; confidence = null; }
  }
  return done({
    attacked: survived,
    confidence: unsure ? null : confidence,
    notes: [tests, ...(second ? [second] : []),
      ...(unsure ? [`The judge could not tell whether a failure is real (the attacker said ${confidence ?? 'nothing'}).`] : []),
      ...(unchecked.length ? [`Not checked: ${unchecked.join('; ')}`] : []),
      ...(concerns.length ? [`Concerns: ${concerns.join('; ')}`] : []),
    ].join('\n'),
  });
}
