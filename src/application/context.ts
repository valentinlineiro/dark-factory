// What every stage shares: the settings, the dependencies, applying an event, running a role.
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { log, readOutput, saveState } from '../adapters/store.ts';
import { type RunContainer } from '../adapters/docker.ts';
import type { Auth, ToolName } from '../adapters/tools.ts';
import { parseCriteria } from '../domain/criteria.ts';
import { charge, limitReached, step, type Event, type Limits, type Role, type RunState } from '../domain/run.ts';
import { runRole, type AgentDeps, type Attempt, type Pick } from './agent.ts';
import type { Remote } from '../adapters/github.ts';
import { kindNote, type Project, type VerifyDeps } from './verify.ts';


/** The checkout: prompts and the like. The user's data is `deps.root`. */
const code = new URL('../../', import.meta.url).pathname;
export interface Settings { limits: Limits & { stepMinutes: number; builderMinutes?: number; shipAgentRuns?: number; memoryGb?: number; minFreeGb?: number; quotaReserve?: number }; roles: Record<Role, Pick[]>; egress: string[]; auth?: Partial<Record<ToolName, Auth>> }
export interface Deps {
  root: string; settings: Settings; run: RunContainer; remove: (name: string) => void;
  home: AgentDeps['home']; say: (message: string) => void;
  notify?: (message: string) => void; // when a run stops; fixed words and the run id only
  remote: (dir: string, state: RunState) => Remote;
  /** Brings the repository to origin's head before a run starts from it (the GitHub App setup, where nobody pulls by hand). */
  sync?: (repo: string, ship: { branch: string; url?: string }) => void;
  checkShip: (repo: string, branch: string, base: string, acceptSecretsExposure?: boolean) => string;
  /** Why the quota would not cover a run of up to this many agent attempts, or null; left out where nothing is metered (tests). */
  quotaShort?: (attempts: number) => Promise<string | null>;
}


export { sha } from '../adapters/store.ts';
export const fresh = (path: string) => { rmSync(path, { recursive: true, force: true }); mkdirSync(path, { recursive: true }); return path; };
export const stepMs = (deps: Deps) => deps.settings.limits.stepMinutes * 60_000;
export const verifyDeps = (deps: Deps, dir: string): VerifyDeps => ({ run: deps.run, remove: deps.remove, home: deps.home,
  judgePicks: deps.settings.roles.judge, stepTimeoutMs: stepMs(deps), say: reporter(deps, dir) });

/** One timed progress line, to the terminal and to progress.log. Its text can come from a model or a container. */
export const reporter = (deps: Deps, dir: string) => (message: string): void => {
  const line = `${new Date().toTimeString().slice(0, 5)}  ${message.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')}`;
  deps.say(line);
  try { appendFileSync(join(dir, 'progress.log'), `${line}\n`); } catch { /* progress never stops a run */ }
};
export const project = (dir: string): Project => JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
export const criteria = (dir: string, from: string) => parseCriteria(JSON.parse(readOutput(join(dir, from), 'criteria.json')), { judged: project(dir).kind !== 'api' && project(dir).kind !== 'unit' });

/** Applies an event, saves, logs, and writes escalation.md when the run stops to ask. */
export function apply(dir: string, state: RunState, event: Event): RunState {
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

export const entries = (dir: string) =>
  readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));

export function charged(dir: string, state: RunState, role: Role, attempts: Attempt[], ms: number): RunState {
  for (const attempt of attempts) log(dir, { kind: 'agent', role, ...attempt });
  const next = charge(state, attempts.length, ms);
  saveState(dir, next);
  return next;
}

/** Why a role produced nothing: the run budget, or no tool able to. */
export const gaveUp = (state: RunState, role: Role, reason: string): Event =>
  limitReached(state) ? { type: 'limit', role, reason: limitReached(state)! } : { type: 'noTool', role, reason };

export async function agent<T>(deps: Deps, dir: string, state: RunState, role: 'definer' | 'builder',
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
export const testNote = (dir: string) => {
  const note = project(dir).testNote;
  return note ? [`About this project's tests:\n${note}`] : [];
};

export const prompt = (deps: Deps, dir: string, role: string, state: RunState) => [
  readFileSync(join(code, 'prompts', `${role}.md`), 'utf8'),
  `Goal: ${state.goal}`,
  ...(role === 'definer' ? [...kindNote(project(dir)), ...testNote(dir)] : []),
  ...(state.note ? [`Since the last attempt:\n${state.note}`] : []),
].join('\n\n');
