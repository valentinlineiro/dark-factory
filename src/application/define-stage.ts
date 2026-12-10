// The definer: done.md and its tests, their rehearsal, and the fix for a faulty test.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cloneAt } from '../adapters/git.ts';
import { hashTree, log, readOutput } from '../adapters/store.ts';
import type { Size } from '../domain/criteria.ts';
import { InvalidOutput, bugError, parseDefiner, parseSize } from '../domain/criteria.ts';
import { limitReached, type RunState } from '../domain/run.ts';
import { rehearse } from './rehearse.ts';
import { changesTests, missingTitle, proposalError, testSources, testsDiff, weakened } from './suspect.ts';
import { kindNote } from './verify.ts';
import { agent, apply, charged, criteria, fresh, gaveUp, project, prompt, reporter, sha, testNote, verifyDeps, type Deps } from './context.ts';

const SEND_BACKS = 2; // faulty tests go back to the definer this often, then to the user

/** The checkout: prompts and the like. The user's data is `deps.root`. */
const code = new URL('../../', import.meta.url).pathname;
export async function define(deps: Deps, dir: string, state: RunState): Promise<RunState> {
  const limit = limitReached(state);
  if (limit) return apply(dir, state, { type: 'limit', role: 'definer', reason: limit });
  const repo = join(fresh(join(dir, 'out/definer')), 'repo');
  cloneAt(join(dir, 'host.git'), state.baseCommit, repo);
  const out = join(dir, 'out/definer/done');
  if (existsSync(join(dir, 'done'))) cpSync(join(dir, 'done'), out, { recursive: true });
  else mkdirSync(out);

  const { result, state: after } = await agent(deps, dir, state, 'definer', prompt(deps, dir, 'definer', state), [
    { host: repo, path: '/src', readOnly: true }, { host: out, path: '/done', readOnly: false },
  ], (v) => {
    const answer = parseDefiner(v);
    if (answer.status === 'defined') {
      const size = parseSize(v);
      try {
        const files = Object.keys(hashTree(out));
        if (files.some((f) => f.startsWith('tests/attack-')))
          throw new InvalidOutput("files named tests/attack-* are the factory's: name yours otherwise");
        for (const needed of ['done.md', 'sketch.md', 'criteria.json'])
          if (!files.includes(needed)) throw new InvalidOutput(`missing ${needed}`);
        const missing = missingTitle(out, files, criteria(dir, 'out/definer/done'));
        if (missing !== null) throw new InvalidOutput(`no test titled "${missing}" in tests/`);
        const bug = size === 'bug' ? bugError(criteria(dir, 'out/definer/done'), testSources(out, files)) : null;
        if (bug) throw new InvalidOutput(bug);
      } catch (e) { throw new InvalidOutput((e as Error).message); }
      return { ...answer, size };
    }
    return answer;
  });
  if (!result.ok) return apply(dir, after, gaveUp(after, 'definer', result.reason));
  if (result.value.status === 'asked')
    return apply(dir, after, { type: 'asked', role: 'definer', question: result.value.question });
  rmSync(join(dir, 'done'), { recursive: true, force: true });
  cpSync(out, join(dir, 'done'), { recursive: true });
  recordSize(dir, result.value.size);
  writeFileSync(join(dir, 'done.sha'), sha(join(dir, 'done/done.md')));
  return rehearsed(deps, dir, after);
}

/** The user approves the size with everything else, so it goes where they read. */
function recordSize(dir: string, size: Size): void {
  const text = readOutput(join(dir, 'done'), 'done.md').replace(/^Size: (?:small bug|bug|full)(?: \([^)\n]*\))?[ \t]*(?:\r?\n|$)(?:\r?\n)?/gm, '');
  writeFileSync(join(dir, 'done/done.md'), `Size: ${size === 'bug' ? 'small bug (one test)' : 'full'}\n\n${text}`);
  writeFileSync(join(dir, 'size'), size);
}

async function rehearsed(deps: Deps, dir: string, state: RunState): Promise<RunState> {
  const started = Date.now();
  const { summary, defects, attempts } = await rehearse(verifyDeps(deps, dir), dir, state, project(dir), criteria(dir, 'done'));
  const after = charged(dir, state, 'judge', attempts, Date.now() - started);
  const faults = defects.map((d) => `- ${d}`).join('\n');
  writeFileSync(join(dir, 'rehearsal.md'), `${summary}\n${faults ? `\nFaults found in the tests:\n${faults}\n` : ''}`);
  const sentBack = readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"sentBack":true')).length;
  const again = defects.length > 0 && sentBack < SEND_BACKS && limitReached(after) === null;
  log(dir, { kind: 'rehearsal', summary, defects, sentBack: again });
  reporter(deps, dir)(`tests rehearsed: ${summary}${again ? ` ${defects.length} fault(s) sent back to the definer.` : ''}`);
  const defined = apply(dir, after, { type: 'defined' });
  if (!again) return defined;
  return apply(dir, defined, { type: 'redefine', note: [state.note,
    `Your tests were run on today's code and have these faults. Fix them:\n${faults}`].filter(Boolean).join('\n\n') });
}

/** Drafts a fix for the suspected test. Nothing locked changes here: that takes the user's approval. */
export async function fixing(deps: Deps, dir: string, state: RunState): Promise<RunState> {
  const refuse = (from: RunState, reason: string) => apply(dir, from, { type: 'fixRefused', reason });
  const limit = limitReached(state);
  if (limit) return refuse(state, limit);
  const repo = join(fresh(join(dir, 'out/fixer')), 'repo');
  cloneAt(join(dir, 'host.git'), state.baseCommit, repo);
  const out = join(dir, 'out/fixer/done');
  cpSync(join(dir, 'frozen'), out, { recursive: true });
  const report = join(dir, 'report.txt');
  const asked = [
    readFileSync(join(code, 'prompts/fixer.md'), 'utf8'), `Goal: ${state.goal}`,
    ...kindNote(project(dir)), ...testNote(dir),
    `Why a test is suspected:\n${state.fault}`,
    ...(existsSync(report) ? [`Latest check report:\n${readFileSync(report, 'utf8')}`] : []),
  ].join('\n\n');

  const { result, state: after } = await agent(deps, dir, state, 'definer', asked, [
    { host: repo, path: '/src', readOnly: true }, { host: out, path: '/done', readOnly: false },
  ], (v) => {
    const answer = parseDefiner(v);
    if (answer.status === 'defined') {
      let bad: string | null;
      try { bad = proposalError(dir, out) ?? (changesTests(dir, out) ? null : 'nothing under tests/ changed'); }
      catch (e) { bad = (e as Error).message; }
      if (bad) throw new InvalidOutput(bad);
    }
    return answer;
  });
  if (!result.ok) return refuse(after, result.reason);
  if (result.value.status === 'asked') return refuse(after, result.value.question);

  const proposal = join(dir, 'fix');
  rmSync(proposal, { recursive: true, force: true });
  cpSync(out, proposal, { recursive: true });
  const started = Date.now();
  const bad = await weakened(verifyDeps(deps, dir), dir, state.id, project(dir), proposal);
  const checked = charged(dir, after, 'definer', [], Date.now() - started);
  if (bad) return refuse(checked, bad);
  const change = testsDiff(dir);
  writeFileSync(join(dir, 'test-fix.diff'), change);
  return apply(dir, checked, { type: 'fixProposed', question:
    `A locked test looks faulty:\n${state.fault}\n\nProposed change (${join(dir, 'test-fix.diff')}):\n${change.slice(0, 20_000)}` });
}
