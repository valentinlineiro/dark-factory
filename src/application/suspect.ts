// A test that fails build after build may be the thing at fault. Before more builds are spent on it,
// the judge looks; a locked test it blames gets a proposed fix that only the user can apply.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diff } from '../adapters/git.ts';
import { parseSuspects, type Suspect } from '../domain/criteria.ts';
import type { RunState } from '../domain/run.ts';
import { runRole, type Attempt } from './agent.ts';
import { noLinks, viewports, type VerifyDeps } from './verify.ts';

const factory = new URL('../../', import.meta.url).pathname;
const fresh = (path: string) => { rmSync(path, { recursive: true, force: true }); mkdirSync(path, { recursive: true }); return path; };

/** Failing now, failing at the last check of an earlier commit, and not yet judged in this version. */
export function repeated(entries: any[], commit: string, failedTests: string[], version: string): string[] {
  const before: string[] = entries.filter((e) => e.kind === 'checks' && e.commit !== commit).at(-1)?.failedTests ?? [];
  const judged = new Set(entries.filter((e) => e.kind === 'suspect' && e.version === version).flatMap((e) => e.titles));
  return failedTests.filter((title) => before.includes(title) && !judged.has(title));
}

export async function suspect(deps: VerifyDeps, dir: string, state: RunState, titles: string[]):
  Promise<{ verdicts: Suspect[]; attempts: Attempt[] }> {
  const out = fresh(join(dir, 'out/suspect'));
  const view = fresh(join(out, 'view'));
  for (const file of readdirSync(join(dir, 'frozen'))) cpSync(join(dir, 'frozen', file), join(view, file), { recursive: true });
  const shots = join(dir, 'out/verify/results/shots');
  if (existsSync(shots)) cpSync(shots, join(view, 'shots'), { recursive: true, filter: noLinks });
  cpSync(join(dir, 'out/verify/output.txt'), join(view, 'output.txt'));
  writeFileSync(join(view, 'diff.patch'), diff(join(dir, 'host.git'), state.baseCommit, state.commit!));
  const images = viewports.flatMap((v) => existsSync(join(view, 'shots', v))
    ? readdirSync(join(view, 'shots', v)).map((name) => `/view/shots/${v}/${name}`) : []);
  const judged = await runRole({ run: deps.run, home: deps.home, picks: deps.judgePicks }, {
    runId: state.id, role: 'judge', workdir: '/view', mounts: [{ host: view, path: '/view', readOnly: true }], images,
    prompt: [readFileSync(join(factory, 'prompts/suspect.md'), 'utf8'), `Goal: ${state.goal}`,
      `Tests that failed two builds in a row:\n${JSON.stringify(titles, null, 2)}`,
      `Screenshots:\n${images.join('\n') || 'none'}`].join('\n\n'),
    timeoutMs: deps.stepTimeoutMs ?? 1_800_000, excludeVendor: state.builderVendor ?? undefined,
    maxAttempts: state.maxAgentRuns - state.agentRuns, parse: (v) => parseSuspects(v, titles),
  });
  return { verdicts: judged.ok ? judged.value : [], attempts: judged.attempts };
}
