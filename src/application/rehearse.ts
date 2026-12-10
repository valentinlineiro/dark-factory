// Runs the new tests on today's code before anyone builds against them: a test that cannot pass, or a
// screenshot of the wrong moment, shows up here and goes back to the definer, not to the builder.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDefects, type Criterion } from '../domain/criteria.ts';
import { limitReached, type RunState } from '../domain/run.ts';
import { runRole, type Attempt } from './agent.ts';
import { kindNote, noLinks, statusesOf, viewportsOf, withApp, type Project, type VerifyDeps } from './verify.ts';

export interface Rehearsal { summary: string; defects: string[]; attempts: Attempt[] }

const factory = new URL('../../', import.meta.url).pathname;
const fresh = (path: string) => { rmSync(path, { recursive: true, force: true }); mkdirSync(path, { recursive: true }); return path; };

export async function rehearse(deps: VerifyDeps, dir: string, state: RunState, project: Project, criteria: Criterion[]): Promise<Rehearsal> {
  const notChecked = (summary: string, why: string, attempts: Attempt[] = []): Rehearsal =>
    ({ summary: `${summary}The tests' own faults were not checked: ${why}`.trim(), defects: [], attempts });
  const tests = criteria.filter((c) => c.kind === 'test');
  const out = fresh(join(dir, 'out/rehearsal'));
  const results = fresh(join(out, 'results'));
  // The untouched commit, as measureBaseline left it: built and installed.
  const ran = await withApp(deps, state.id, join(dir, 'out/baseline/src'), project,
    (run) => run(join(dir, 'done/tests'), results));
  if ('appFailed' in ran) return notChecked('', 'the app did not start on today\'s code');
  if (ran.value.code !== 0 || ran.value.timedOut) return notChecked('', 'the tests could not run on today\'s code');
  const output = `${ran.value.stdout}\n${ran.value.stderr}`.trim().slice(-60_000); // both screen sizes, not only the last

  const viewports = viewportsOf(project);
  const passing = tests.filter((c) => viewports.every((v) => {
    const found = statusesOf(results, v, c.testTitle!).flat();
    return found.length > 0 && found.every((s) => s === 'expected');
  }));
  const summary = tests.length === 0 ? '' : `On today's code, ${tests.length - passing.length} of ${tests.length} tests fail.` +
    (passing.length ? ` Passing already: criteria ${passing.map((c) => c.id).join(', ')}.` : '') + '\n';
  const vacuous = tests.length > 0 && passing.length === tests.length
    ? ['every test already passes on today\'s code, so none of them shows that the goal was reached'] : [];

  const limit = limitReached(state);
  if (limit) return { ...notChecked(summary, limit), defects: vacuous };
  const view = fresh(join(out, 'view'));
  for (const file of readdirSync(join(dir, 'done'))) cpSync(join(dir, 'done', file), join(view, file), { recursive: true });
  const shots = join(results, 'shots');
  if (existsSync(shots)) cpSync(shots, join(view, 'shots'), { recursive: true, filter: noLinks });
  writeFileSync(join(view, 'output.txt'), output);
  const images = viewports.flatMap((v) => existsSync(join(view, 'shots', v))
    ? readdirSync(join(view, 'shots', v)).map((name) => `/view/shots/${v}/${name}`) : []);
  const reviewed = await runRole({ run: deps.run, home: deps.home, say: deps.say, picks: deps.judgePicks }, {
    runId: state.id, role: 'judge', workdir: '/view', mounts: [{ host: view, path: '/view', readOnly: true }], images,
    prompt: [readFileSync(join(factory, 'prompts/rehearsal.md'), 'utf8'), ...kindNote(project, 'api-review.md'), `Goal: ${state.goal}`, summary,
      `Screenshots:\n${images.join('\n') || 'none'}`].join('\n\n'),
    timeoutMs: deps.stepTimeoutMs ?? 1_800_000, maxAttempts: state.maxAgentRuns - state.agentRuns, parse: parseDefects,
  });
  if (!reviewed.ok) return { ...notChecked(summary, reviewed.reason, reviewed.attempts), defects: vacuous };
  return { summary: summary.trim(), defects: [...vacuous, ...reviewed.value], attempts: reviewed.attempts };
}
