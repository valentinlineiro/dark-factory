// The builder, the checks on its commit, and the preview.
import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchBundle } from '../adapters/git.ts';
import { log } from '../adapters/store.ts';
import { parseBuilder } from '../domain/criteria.ts';
import { limitReached, type Event, type RunState } from '../domain/run.ts';
import { isAttack, repeated, suspect } from './suspect.ts';
import { verify } from './verify.ts';
import { agent, apply, charged, criteria, entries, fresh, gaveUp, project, prompt, reporter, sha, verifyDeps, type Deps } from './context.ts';

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

async function workspaceHead(deps: Deps, dir: string, id: string): Promise<string> {
  const r = await deps.run({
    name: `df-${id}-head`, argv: ['git', '-c', 'safe.directory=*', 'rev-parse', 'HEAD'],
    mounts: [{ host: join(dir, 'work'), path: '/src', readOnly: true }], workdir: '/src', timeoutMs: 60_000,
  });
  return r.stdout.trim();
}

export async function build(deps: Deps, dir: string, state: RunState): Promise<RunState> {
  const limit = limitReached(state);
  if (limit) return apply(dir, state, { type: 'limit', role: 'builder', reason: limit });
  const given = fresh(join(dir, 'out/builder/done'));
  for (const file of ['done.md', 'sketch.md']) cpSync(join(dir, 'frozen', file), join(given, file));

  const { result, state: after } = await agent(deps, dir, state, 'builder', prompt(deps, dir, 'builder', state), [
    { host: join(dir, 'work'), path: '/src', readOnly: false }, { host: given, path: '/done', readOnly: true },
  ], parseBuilder);
  if (!result.ok) return apply(dir, after, gaveUp(after, 'builder', result.reason));
  if (result.value.status === 'blocked')
    return apply(dir, after, { type: 'asked', role: 'builder', question: result.value.reason });
  const commit = await workspaceHead(deps, dir, state.id);
  // No results for the last commit: "done" changed since it was checked, so check it against what stands now.
  if (commit && commit === state.commit && state.results.length === 0)
    return apply(dir, after, { type: 'built', commit, vendor: state.builderVendor! });
  if (!commit || commit === (state.commit ?? state.baseCommit))
    return apply(dir, after, { type: 'buildFailed', report: 'the builder made no new commit' });
  return apply(dir, after, { type: 'built', commit, vendor: result.vendor });
}

export async function check(deps: Deps, dir: string, state: RunState): Promise<RunState> {
  const list = criteria(dir, 'frozen');
  const limit = limitReached(state);
  if (limit && list.some((c) => c.kind === 'judged'))
    return apply(dir, state, { type: 'limit', role: 'judge', reason: limit });
  const started = Date.now();
  const outcome = await verify(verifyDeps(deps, dir), dir, state, project(dir), list);
  const after = charged(dir, state, 'judge', outcome.attempts, Date.now() - started);
  if ('noTool' in outcome) return apply(dir, after, gaveUp(after, 'judge', outcome.noTool));
  const { results, report, failedTests } = outcome;
  const version = sha(join(dir, 'frozen.json'));
  const proven = new Set(list.filter(isAttack).map((c) => c.testTitle));
  const candidates = repeated(entries(dir), state.commit!, failedTests, version).filter((title) => !proven.has(title));
  log(dir, { kind: 'checks', results, commit: state.commit, failedTests });
  writeFileSync(join(dir, 'report.txt'), report);
  const failing = results.filter((r) => r.status !== 'pass').map((r) => r.id);
  reporter(deps, dir)(`checks: ${results.length - failing.length} of ${results.length} criteria pass` +
    (failing.length ? `; not passing: ${failing.join(', ')}` : ''));
  const verified: Event = { type: 'verified', results, report };
  if (!candidates.length || !results.some((r) => r.status === 'fail') || limitReached(after))
    return apply(dir, after, verified);

  const asked = Date.now();
  const { verdicts, attempts } = await suspect(verifyDeps(deps, dir), dir, after, candidates, project(dir));
  const looked = charged(dir, after, 'judge', attempts, Date.now() - asked);
  log(dir, { kind: 'suspect', version, titles: candidates, verdicts });
  const fault = verdicts.filter((v) => v.fault === 'test').map((v) => `"${v.title}": ${v.why}`).join('\n');
  return apply(dir, looked, fault ? { type: 'suspect', fault, results, report } : verified);
}

export function preview(deps: Deps, dir: string, state: RunState): void {
  const branch = `factory/${state.id}`;
  fetchBundle(state.repo, join(dir, 'candidate.bundle'), branch);
  const { serve, url } = project(dir);
  const port = new URL(url).port;
  const src = join(dir, 'out/verify/src'); // the commit as it was checked, already installed
  deps.say(`Preview ready. The commit is on branch ${branch}; nothing was pushed.\n` +
    `It is code no one has reviewed, so this runs it in a container. Then open ${url}\n\n` +
    `  docker run --rm -it -p 127.0.0.1:${port}:${port} -v ${quote(`${src}:/src`)} -w /src dark-factory:latest bash -c ${quote(serve)}\n\n` +
    (state.phase === 'preview' ? `Then: factory verdict ${state.id} yes|no` : ''));
}
