// The factory's commands. Each step saves state, so a killed factory resumes where it was.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { basename, join, resolve } from 'node:path';
import { bareClone, cloneAt, head } from '../adapters/git.ts';
import { hashTree, loadState, log, runDir, saveState } from '../adapters/store.ts';
import { takeLock, endHolder } from '../adapters/lock.ts';
import { roleContainers } from '../adapters/docker.ts';
import { awaitsShipDecision, newRun, step, type RunState } from '../domain/run.ts';
import { proposalError } from './suspect.ts';
import { rollback } from './ship.ts';
import { measureBaseline, type Project } from './verify.ts';

export { reporter, type Deps, type Settings } from './context.ts';
import { apply, criteria, project, reporter, sha, verifyDeps, type Deps } from './context.ts';
import { define, fixing } from './define-stage.ts';
import { build, check, preview } from './build-stage.ts';
import { SHIP_WAIT, attacking, record, shipApply, shipping } from './ship-stage.ts';

const STILL_MS = 5 * 60_000;
const KEEP_EDIT = 'The user edited /done/done.md. Keep their text and make criteria and tests match it.';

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
