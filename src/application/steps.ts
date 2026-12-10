// The factory's commands. Each step saves state, so a killed factory resumes where it was.
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { basename, join, resolve } from 'node:path';
import { bareClone, cloneAt, fetchBundle, head } from '../adapters/git.ts';
import { hashTree, loadState, log, readOutput, runDir, saveState } from '../adapters/store.ts';
import { takeLock, endHolder } from '../adapters/lock.ts';
import { roleContainers, type RunContainer } from '../adapters/docker.ts';
import type { Size } from '../domain/criteria.ts';
import { InvalidOutput, bugError, parseBuilder, parseCriteria, parseDefiner, parseSize } from '../domain/criteria.ts';
import { PROOF, awaitsShipDecision, charge, limitReached, newRun, step, type Event, type Limits, type Role, type RunState } from '../domain/run.ts';
import { runRole, type AgentDeps, type Attempt, type Pick } from './agent.ts';
import { attack } from './attack.ts';
import { rehearse } from './rehearse.ts';
import { changesTests, isAttack, missingTitle, proposalError, repeated, suspect, testSources, testsDiff, weakened } from './suspect.ts';
import { rollback, ship } from './ship.ts';
import { appendRecord, earnedAutonomy, readRecord, type Line } from '../adapters/record.ts';
import type { Remote } from '../adapters/github.ts';
import { measureBaseline, verify, type Project, type VerifyDeps } from './verify.ts';

export interface Settings { limits: Limits & { stepMinutes: number; builderMinutes?: number; shipAgentRuns?: number }; roles: Record<Role, Pick[]>; egress: string[] }
export interface Deps {
  root: string; settings: Settings; run: RunContainer; remove: (name: string) => void;
  home: AgentDeps['home']; say: (message: string) => void;
  notify?: (message: string) => void; // when a run stops; fixed words and the run id only
  remote: (dir: string, state: RunState) => Remote;
  checkShip: (repo: string, branch: string, base: string, acceptSecretsExposure?: boolean) => string;
}

const SHIP_WAIT = { pollMs: 20_000, timeoutMs: 30 * 60_000 };
const KEEP_EDIT = 'The user edited /done/done.md. Keep their text and make criteria and tests match it.';
const SEND_BACKS = 2; // faulty tests go back to the definer this often, then to the user

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const fresh = (path: string) => { rmSync(path, { recursive: true, force: true }); mkdirSync(path, { recursive: true }); return path; };
const stepMs = (deps: Deps) => deps.settings.limits.stepMinutes * 60_000;
const verifyDeps = (deps: Deps, dir: string): VerifyDeps => ({ run: deps.run, remove: deps.remove, home: deps.home,
  judgePicks: deps.settings.roles.judge, stepTimeoutMs: stepMs(deps), say: reporter(deps, dir) });
const STILL_MS = 5 * 60_000;

/** One timed progress line, to the terminal and to progress.log. Its text can come from a model or a container. */
export const reporter = (deps: Deps, dir: string) => (message: string): void => {
  const line = `${new Date().toTimeString().slice(0, 5)}  ${message.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')}`;
  deps.say(line);
  try { appendFileSync(join(dir, 'progress.log'), `${line}\n`); } catch { /* progress never stops a run */ }
};
const project = (dir: string): Project => JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
const criteria = (dir: string, from: string) => parseCriteria(JSON.parse(readOutput(join(dir, from), 'criteria.json')));

/** Applies an event, saves, logs, and writes escalation.md when the run stops to ask. */
function apply(dir: string, state: RunState, event: Event): RunState {
  const next = step(state, event);
  saveState(dir, next);
  log(dir, { kind: 'event', event, phase: next.phase });
  if (next.escalation) {
    const { stuck, kind, progress, question } = next.escalation;
    writeFileSync(join(dir, 'escalation.md'),
      `# The factory needs you\n\nGoal: ${next.goal}\n\nStage: ${stuck} (${kind})\n\nProgress: ${progress}\n\n## Question\n\n${question}\n`);
    if (kind === 'protected' || kind === 'confidence') appendFileSync(join(dir, 'escalation.md'),
      `\nShip it anyway: factory ship ${next.id}\nSend it back: factory answer ${next.id} "…"\n`);
    if (kind === 'ship') appendFileSync(join(dir, 'escalation.md'),
      `\nTry again or keep watching: factory ship ${next.id}\n${next.pushed ? `Undo: factory rollback ${next.id}\n` : ''}`);
    if (kind === 'faulty-test') appendFileSync(join(dir, 'escalation.md'),
      `\nUse the fixed tests: factory approve ${next.id}\nBuild again instead: factory answer ${next.id} "…"\n`);
    if (kind === 'fix-refused') appendFileSync(join(dir, 'escalation.md'), `\nBuild again instead: factory answer ${next.id} "…"\n`);
  } else if (next.phase === 'reverted')
    // Left on disk: an unattended run must not say "check production" only on a closed terminal.
    writeFileSync(join(dir, 'escalation.md'), `# Rolled back\n\nGoal: ${next.goal}\n\n${next.note}\n`);
  else rmSync(join(dir, 'escalation.md'), { force: true });
  return next;
}

const entries = (dir: string) =>
  readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));

function charged(dir: string, state: RunState, role: Role, attempts: Attempt[], ms: number): RunState {
  for (const attempt of attempts) log(dir, { kind: 'agent', role, ...attempt });
  const next = charge(state, attempts.length, ms);
  saveState(dir, next);
  return next;
}

/** Why a role produced nothing: the run budget, or no tool able to. */
const gaveUp = (state: RunState, role: Role, reason: string): Event =>
  limitReached(state) ? { type: 'limit', role, reason: limitReached(state)! } : { type: 'noTool', role, reason };

async function agent<T>(deps: Deps, dir: string, state: RunState, role: 'definer' | 'builder',
  prompt: string, mounts: { host: string; path: string; readOnly: boolean }[], parse: (v: unknown) => T) {
  const started = Date.now();
  // A hung builder must not hold the run: its own shorter limit, then the next tool, in the same workspace.
  const builder = role === 'builder';
  const minutes = deps.settings.limits.builderMinutes;
  const result = await runRole({ run: deps.run, home: deps.home, say: reporter(deps, dir), picks: deps.settings.roles[role] }, {
    runId: state.id, role, prompt, workdir: '/src', mounts, images: [], nextOnTimeout: builder,
    timeoutMs: builder && minutes !== undefined ? minutes * 60_000 : stepMs(deps),
    maxAttempts: state.maxAgentRuns - state.agentRuns, parse,
  });
  return { result, state: charged(dir, state, role, result.attempts, Date.now() - started) };
}

/** What the project says about its tests, for whoever writes them. */
const testNote = (dir: string) => {
  const note = project(dir).testNote;
  return note ? [`About this project's tests:\n${note}`] : [];
};

const prompt = (deps: Deps, dir: string, role: string, state: RunState) => [
  readFileSync(join(deps.root, 'prompts', `${role}.md`), 'utf8'),
  `Goal: ${state.goal}`,
  ...(role === 'definer' ? testNote(dir) : []),
  ...(state.note ? [`Since the last attempt:\n${state.note}`] : []),
].join('\n\n');

async function define(deps: Deps, dir: string, state: RunState): Promise<RunState> {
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
async function fixing(deps: Deps, dir: string, state: RunState): Promise<RunState> {
  const refuse = (from: RunState, reason: string) => apply(dir, from, { type: 'fixRefused', reason });
  const limit = limitReached(state);
  if (limit) return refuse(state, limit);
  const repo = join(fresh(join(dir, 'out/fixer')), 'repo');
  cloneAt(join(dir, 'host.git'), state.baseCommit, repo);
  const out = join(dir, 'out/fixer/done');
  cpSync(join(dir, 'frozen'), out, { recursive: true });
  const report = join(dir, 'report.txt');
  const asked = [
    readFileSync(join(deps.root, 'prompts/fixer.md'), 'utf8'), `Goal: ${state.goal}`,
    ...testNote(dir),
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

async function workspaceHead(deps: Deps, dir: string, id: string): Promise<string> {
  const r = await deps.run({
    name: `df-${id}-head`, argv: ['git', '-c', 'safe.directory=*', 'rev-parse', 'HEAD'],
    mounts: [{ host: join(dir, 'work'), path: '/src', readOnly: true }], workdir: '/src', timeoutMs: 60_000,
  });
  return r.stdout.trim();
}

async function build(deps: Deps, dir: string, state: RunState): Promise<RunState> {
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

async function check(deps: Deps, dir: string, state: RunState): Promise<RunState> {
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
  const { verdicts, attempts } = await suspect(verifyDeps(deps, dir), dir, after, candidates);
  const looked = charged(dir, after, 'judge', attempts, Date.now() - asked);
  log(dir, { kind: 'suspect', version, titles: candidates, verdicts });
  const fault = verdicts.filter((v) => v.fault === 'test').map((v) => `"${v.title}": ${v.why}`).join('\n');
  return apply(dir, looked, fault ? { type: 'suspect', fault, results, report } : verified);
}

function preview(deps: Deps, dir: string, state: RunState): void {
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

async function attacking(deps: Deps, dir: string, state: RunState): Promise<RunState> {
  const limit = limitReached(state);
  if (limit) return apply(dir, state, { type: 'limit', role: 'attacker', reason: limit });
  const started = Date.now();
  const settings = project(dir);
  const outcome = await attack({ ...verifyDeps(deps, dir), attackerPicks: deps.settings.roles.attacker },
    dir, state, settings, settings.ship!.protected ?? []);
  const after = charged(dir, state, 'attacker', outcome.attempts, Date.now() - started);
  if ('noTool' in outcome) return apply(dir, after, gaveUp(after, 'attacker', outcome.noTool));
  const earned = earnedAutonomy(readRecord(deps.root), basename(state.repo), state.threshold!, PROOF);
  return apply(dir, after, { ...outcome.event, earned });
}

/** Applies a ship's events, saying each: the wait for a deploy is otherwise silent. */
const shipApply = (deps: Deps, dir: string) => (state: RunState, event: Event): RunState => {
  const next = apply(dir, state, event);
  const said = event.type === 'pushing' ? `pushing ${event.commit.slice(0, 8)}`
    : event.type === 'sent' ? 'pushed; waiting for the deploy workflow'
    : event.type === 'shipped' ? 'shipped'
    : event.type === 'shipFailed' || event.type === 'rolledBack' ? event.reason : null;
  if (said) reporter(deps, dir)(said);
  return next;
};

const shipping = (deps: Deps, dir: string, state: RunState): Promise<RunState> =>
  ship(deps.remote(dir, state), state, shipApply(deps, dir), SHIP_WAIT);

function record(deps: Deps, dir: string, state: RunState, event: Line['event'], verdictValue: Line['verdict'] = null): void {
  appendRecord(deps.root, {
    run: state.id, project: basename(state.repo), goal: state.goal, event, confidence: state.confidence,
    threshold: state.threshold, decidedBy: state.decidedBy,
    commit: state.sent ? state.pushed : null, verdict: verdictValue,
  });
}

/** Pops up if the work dies: nobody may be watching the terminal. */
async function watched<T>(deps: Deps, dir: string, work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    deps.notify?.(`Run ${basename(dir)} stopped with an error`);
    throw error;
  }
}

const STOPPED: Partial<Record<RunState['phase'], string>> = {
  'awaiting-approval': 'needs your approval', escalated: 'needs your answer', preview: 'has a preview ready',
  shipped: 'shipped', reverted: 'was rolled back',
};
const notifyStop = (deps: Deps, state: RunState) => {
  const words = STOPPED[state.phase];
  if (words) deps.notify?.(`Run ${state.id} ${words}`);
};

/** Works until there is a preview, a shipped change, a question, or done.md waiting for approval. */
export const drive = (deps: Deps, dir: string): Promise<void> => watched(deps, dir, () => work(deps, dir));

async function work(deps: Deps, dir: string): Promise<void> {
  let state = loadState(dir);
  if (state.phase === 'stopped') return deps.say(`Run ${state.id} was stopped; nothing can change it.`);
  const steps = { defining: define, building: build, verifying: check, fixing, attacking, shipping } as const;
  let worked = false;
  while (state.phase in steps) {
    worked = true;
    const report = reporter(deps, dir), phase = state.phase;
    report(`${phase} (build ${state.builds}, ${state.agentRuns} agent runs)`);
    let minutes = 0;
    const still = setInterval(() => report(`still ${phase} (${minutes += STILL_MS / 60_000} min)`), STILL_MS).unref();
    try { state = await steps[phase as keyof typeof steps](deps, dir, state); }
    finally { clearInterval(still); }
  }
  if (worked) notifyStop(deps, state);
  const kind = state.escalation?.kind;
  const shipDecision = awaitsShipDecision(state);
  const unconfirmed = kind === 'ship' && state.pushed !== null;
  if (worked && (state.phase === 'shipped' || state.phase === 'reverted' || shipDecision || unconfirmed)) record(deps, dir, state, 'decision');
  if (worked && state.phase === 'reverted') record(deps, dir, state, 'rollback');
  if (state.phase === 'preview') preview(deps, dir, state);
  else if (state.phase === 'shipped')
    deps.say(`Shipped ${state.pushed}: deployed and the smoke test passed. Pull to update your checkout.\n` +
      `Then: factory verdict ${state.id} yes|no\nUndo: factory rollback ${state.id}`);
  else if (state.phase === 'reverted') deps.say(state.note!);
  else if (state.phase === 'escalated') {
    const hint = kind === 'builds' && shipDecision ? `\nAnswer with: factory answer ${state.id} "…"\nOr ship it as it is: factory ship ${state.id}`
      : shipDecision || kind === 'ship' || kind === 'faulty-test' || kind === 'fix-refused' ? '' : `\nAnswer with: factory answer ${state.id} "…"`;
    deps.say(`${readFileSync(join(dir, 'escalation.md'), 'utf8')}${hint}`);
    // Something to try before deciding. The question above matters more than a branch name clash.
    if (shipDecision) try { preview(deps, dir, state); } catch (error) {
      deps.say(`No preview: ${(error as Error).message}`);
    }
  }
  else {
    const note = join(dir, 'rehearsal.md');
    deps.say(`${existsSync(note) ? `${readFileSync(note, 'utf8')}\n` : ''}` +
      `Read ${join(dir, 'done')}/done.md and sketch.md, edit done.md if needed, then: factory approve ${state.id}\n` +
      `Or send it back: factory answer ${state.id} "…"`);
  }
}

function thresholdOf({ threshold = 80 }: NonNullable<Project['ship']>): number {
  if (!(Number.isInteger(threshold) && threshold >= 0 && threshold <= 100))
    throw new Error(`ship.threshold must be a whole number from 0 to 100, not ${threshold}`);
  return threshold;
}

export async function createRun(deps: Deps, repo: string, goal: string, name?: string): Promise<string> {
  const source = resolve(repo);
  const settings: Project = JSON.parse(readFileSync(join(deps.root, 'projects', `${name ?? basename(source)}.json`), 'utf8'));
  const { commit, dirty } = head(source);
  const { cpus } = settings;
  if (cpus !== undefined && !(Number.isInteger(cpus) && cpus >= 1))
    throw new Error(`cpus must be a whole number from 1, not ${cpus}`);
  let threshold: number | null = null;
  if (settings.ship) {
    threshold = thresholdOf(settings.ship);
    settings.ship.url = deps.checkShip(source, settings.ship.branch, commit, settings.ship.acceptSecretsExposure);
  }
  if (dirty) deps.say(`Note: ${source} has uncommitted changes. The run builds from ${commit.slice(0, 8)} without them.`);
  const id = `${new Date().toISOString().slice(0, 10)}-${randomBytes(3).toString('hex')}`;
  const dir = runDir(resolve(deps.root), id);
  mkdirSync(dir, { recursive: true });
  const release = takeLock(dir);
  try {
    await start(deps, dir, id, source, commit, goal, settings, threshold, dirty);
  } finally { release(); }
  return dir;
}

async function start(deps: Deps, dir: string, id: string, source: string, commit: string, goal: string,
  settings: Project, threshold: number | null, dirty: boolean): Promise<void> {
  bareClone(source, join(dir, 'host.git'));
  cloneAt(source, commit, join(dir, 'work'));
  writeFileSync(join(dir, 'project.json'), JSON.stringify(settings, null, 2));
  deps.say(`Run ${id}: measuring the tests that pass today…`);
  await watched(deps, dir, () => measureBaseline(verifyDeps(deps, dir), dir, id, commit, settings));
  const limits = threshold === null ? deps.settings.limits
    : { ...deps.settings.limits, agentRuns: deps.settings.limits.shipAgentRuns ?? 20 };
  saveState(dir, newRun(id, goal, source, commit, limits, threshold));
  log(dir, { kind: 'created', goal, repo: source, commit, dirty });
  await drive(deps, dir);
}

export async function approve(deps: Deps, dir: string): Promise<void> {
  const state = loadState(dir);
  if (state.escalation?.kind === 'faulty-test') return approveFix(deps, dir, state);
  if (state.phase !== 'awaiting-approval') throw new Error(`nothing to approve: the run is ${state.phase}`);
  if (sha(join(dir, 'done/done.md')) !== readFileSync(join(dir, 'done.sha'), 'utf8')) {
    apply(dir, state, { type: 'redefine', note: KEEP_EDIT });
    return drive(deps, dir);
  }
  criteria(dir, 'done');
  rmSync(join(dir, 'frozen'), { recursive: true, force: true });
  cpSync(join(dir, 'done'), join(dir, 'frozen'), { recursive: true });
  writeFileSync(join(dir, 'frozen.json'), JSON.stringify(hashTree(join(dir, 'frozen'))));
  apply(dir, state, { type: 'approved' });
  deps.say(`Approved. Start with: factory run ${state.id}`);
}

/** Locks the proposed tests; the build that is there gets checked again. */
function approveFix(deps: Deps, dir: string, state: RunState): void {
  const proposal = join(dir, 'fix');
  const bad = proposalError(dir, proposal);
  if (bad) throw new Error(bad);
  rmSync(join(dir, 'frozen/tests'), { recursive: true, force: true });
  cpSync(join(proposal, 'tests'), join(dir, 'frozen/tests'), { recursive: true });
  writeFileSync(join(dir, 'frozen.json'), JSON.stringify(hashTree(join(dir, 'frozen'))));
  apply(dir, state, { type: 'fixApproved' });
  deps.say(`Fix locked. Recheck the same build with: factory run ${state.id}`);
}

/** Checks the build that is there again, without building. */
export async function recheck(deps: Deps, dir: string): Promise<void> {
  apply(dir, loadState(dir), { type: 'recheck' });
  await drive(deps, dir);
}

/** The user points at a faulty test the factory did not notice. */
export async function fixTest(deps: Deps, dir: string, text: string): Promise<void> {
  apply(dir, loadState(dir), { type: 'suspect', fault: text });
  await drive(deps, dir);
}

const CLI = fileURLToPath(new URL('../cli.ts', import.meta.url));

/** Ends the run for good: whoever is working on it, its containers, and then the run itself. */
export async function stopRun(deps: Deps, dir: string, cli = CLI): Promise<void> {
  if (!existsSync(dir)) throw new Error(`there is no such run: ${basename(dir)}`);
  const started = () => existsSync(join(dir, 'state.json')); // not while today's tests are still measured
  if (started()) step(loadState(dir), { type: 'stop' }); // refused before anything is ended
  await endHolder(dir, cli);
  for (const name of roleContainers(basename(dir))) deps.remove(name);
  if (started()) {
    const release = takeLock(dir);
    try { apply(dir, loadState(dir), { type: 'stop' }); } finally { release(); }
  }
  deps.say('Stopped. The folder stays; this run cannot be resumed.');
}

export interface AnswerOptions { addRuns?: number; addHours?: number; rulings?: Record<number, 'pass' | 'fail'>; redefine?: boolean }

/** Before approval nothing is stopped: the user's words go to the definer, not into `done.md`. */
async function sendBack(deps: Deps, dir: string, state: RunState, text: string, options: AnswerOptions): Promise<void> {
  if (!text.trim()) throw new Error('write something first');
  if (options.addRuns !== undefined || options.addHours !== undefined || options.rulings)
    throw new Error('--add-runs, --add-hours and --rule have nothing to act on before approval');
  const edited = sha(join(dir, 'done/done.md')) !== readFileSync(join(dir, 'done.sha'), 'utf8');
  apply(dir, state, { type: 'redefine', note: [`The user says: ${text}`, ...(edited ? [KEEP_EDIT] : [])].join('\n\n') });
  await drive(deps, dir);
}

export async function answer(deps: Deps, dir: string, text: string, options: AnswerOptions): Promise<void> {
  const state = loadState(dir);
  if (state.phase === 'awaiting-approval') return sendBack(deps, dir, state, text, options);
  if (state.phase !== 'escalated') throw new Error(`there is no question to answer: the run is ${state.phase}`);
  const { redefine, ...rest } = options;
  apply(dir, state, redefine ? { type: 'redefine', note: `The user says: ${text}` } : { type: 'answered', text, ...rest });
  await drive(deps, dir);
}

/** The user ships what the factory would not, or resumes a ship that stopped. */
export async function shipNow(deps: Deps, dir: string, name?: string): Promise<void> {
  const state = loadState(dir);
  if (state.phase !== 'preview') apply(dir, state, { type: 'forceShip' });
  else shipPreview(deps, dir, state, name);
  await drive(deps, dir);
}

/** A preview run holds no shipping settings: they are read from the project's file as it is now. */
function shipPreview(deps: Deps, dir: string, state: RunState, name = basename(state.repo)): void {
  const file = join(deps.root, 'projects', `${name}.json`);
  const { ship }: Project = JSON.parse(readFileSync(file, 'utf8'));
  if (!ship) throw new Error(`${file} has no shipping settings: add "ship", then ship again`);
  const threshold = thresholdOf(ship);
  ship.url = deps.checkShip(state.repo, ship.branch, state.baseCommit, ship.acceptSecretsExposure);
  writeFileSync(join(dir, 'project.json'), JSON.stringify({ ...project(dir), ship }, null, 2));
  deps.say('Note: this run was a preview, so the change was never attacked.');
  apply(dir, state, { type: 'forceShip', threshold });
}

export async function rollbackRun(deps: Deps, dir: string): Promise<void> {
  const state = loadState(dir);
  if (!state.pushed || !(state.phase === 'shipped' || state.escalation?.kind === 'ship'))
    throw new Error(`there is nothing to roll back: the run is ${state.phase}`);
  log(dir, { kind: 'rollback-asked' });
  const next = await watched(deps, dir, () =>
    rollback(deps.remote(dir, state), state, shipApply(deps, dir), SHIP_WAIT, 'you asked'));
  notifyStop(deps, next);
  if (next.phase === 'reverted') record(deps, dir, next, 'rollback');
  deps.say(next.phase === 'reverted' ? next.note! : readFileSync(join(dir, 'escalation.md'), 'utf8'));
}

export function verdict(deps: Deps, dir: string, value: 'yes' | 'no'): void {
  const state = loadState(dir);
  if (!['preview', 'shipped', 'reverted'].includes(state.phase))
    throw new Error(`there is no preview or shipped change to judge: the run is ${state.phase}`);
  log(dir, { kind: 'verdict', verdict: value });
  if (state.threshold !== null) record(deps, dir, state, 'verdict', value);
  deps.say(`Recorded: ${value}`);
}
