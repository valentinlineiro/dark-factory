// What happens next in a run. Pure: no files, containers or agents.

export type Role = 'definer' | 'builder' | 'judge';
export type Phase = 'defining' | 'awaiting-approval' | 'building' | 'verifying' | 'preview' | 'escalated';
export type Status = 'pass' | 'fail' | 'unsure';

export interface Limits { builds: number; agentRuns: number; hours: number }
export interface CriterionResult { id: number; status: Status; evidence: string; ruledByUser?: boolean }
export interface Escalation {
  stuck: Role;
  kind: 'question' | 'blocked' | 'builds' | 'unsure' | 'limit' | 'no-tool';
  question: string;
  progress: string;
}
export interface RunState {
  id: string; goal: string; repo: string; baseCommit: string; phase: Phase;
  builds: number; buildAllowance: number; agentRuns: number; maxAgentRuns: number;
  activeMs: number; maxMs: number;
  commit: string | null; builderVendor: string | null; results: CriterionResult[];
  note: string | null; // failure report or user's answer, for the next agent run
  escalation: Escalation | null;
}
export type Event =
  | { type: 'defined' }
  | { type: 'approved' }
  | { type: 'redefine'; note: string }
  | { type: 'asked'; role: Role; question: string }
  | { type: 'built'; commit: string; vendor: string }
  | { type: 'buildFailed'; report: string }
  | { type: 'verified'; results: CriterionResult[]; report: string }
  | { type: 'noTool'; role: Role; reason: string }
  | { type: 'limit'; role: Role; reason: string }
  | { type: 'answered'; text: string; addRuns?: number; addHours?: number; rulings?: Record<number, 'pass' | 'fail'> };

export class InvalidTransition extends Error {}

const HOUR = 3_600_000;
const phaseOf: Record<Role, Phase> = { definer: 'defining', builder: 'building', judge: 'verifying' };

export function newRun(id: string, goal: string, repo: string, baseCommit: string, limits: Limits): RunState {
  return {
    id, goal, repo, baseCommit, phase: 'defining',
    builds: 0, buildAllowance: limits.builds, agentRuns: 0, maxAgentRuns: limits.agentRuns,
    activeMs: 0, maxMs: limits.hours * HOUR,
    commit: null, builderVendor: null, results: [], note: null, escalation: null,
  };
}

export function charge(state: RunState, runs: number, ms: number): RunState {
  return { ...state, agentRuns: state.agentRuns + runs, activeMs: state.activeMs + ms };
}

export function limitReached(state: RunState): string | null {
  if (state.agentRuns >= state.maxAgentRuns) return `all ${state.maxAgentRuns} agent runs are spent`;
  if (state.activeMs >= state.maxMs) return `the time limit of ${state.maxMs / HOUR} hours is spent`;
  return null;
}

function escalate(state: RunState, stuck: Role, kind: Escalation['kind'], question: string): RunState {
  const progress = `${state.builds} build(s), ${state.agentRuns} agent run(s)` +
    (state.commit ? `, last commit ${state.commit}` : '');
  return { ...state, phase: 'escalated', escalation: { stuck, kind, question, progress } };
}

function afterFailure(state: RunState, report: string): RunState {
  const next = { ...state, note: report };
  if (next.builds < next.buildAllowance) return { ...next, phase: 'building', escalation: null };
  return escalate(next, 'builder', 'builds', `${next.builds} builds failed. Last report:\n${report}`);
}

function judged(state: RunState, results: CriterionResult[], report: string): RunState {
  const next = { ...state, results };
  if (results.some((r) => r.status === 'fail')) return afterFailure(next, report);
  const unsure = results.filter((r) => r.status === 'unsure');
  if (results.length > 0 && unsure.length === 0) return { ...next, phase: 'preview', escalation: null, note: null };
  const list = unsure.map((r) => `criterion ${r.id}: ${r.evidence}`).join('\n') || 'nothing was checked';
  return escalate({ ...next, note: report }, 'judge', 'unsure', `Pass or fail?\n${list}`);
}

function answered(state: RunState, event: Event & { type: 'answered' }): RunState {
  const { stuck, kind } = state.escalation!;
  const note = [state.note, `The user says: ${event.text}`].filter(Boolean).join('\n\n');
  const resumed: RunState = { ...state, note, phase: phaseOf[stuck], escalation: null };

  if (event.rulings) {
    if (kind !== 'unsure') throw new InvalidTransition('nothing here is waiting for a ruling');
    const rulings = new Map(Object.entries(event.rulings).map(([id, s]) => [Number(id), s]));
    for (const id of rulings.keys()) {
      if (state.results.find((r) => r.id === id)?.status !== 'unsure')
        throw new InvalidTransition(`criterion ${id} is not waiting for a ruling`);
    }
    const results = state.results.map((r) =>
      rulings.has(r.id) ? { ...r, status: rulings.get(r.id)!, ruledByUser: true } : r);
    return judged(resumed, results, note);
  }
  if (kind === 'builds') return { ...resumed, buildAllowance: state.buildAllowance + 1 };
  if (kind === 'limit') {
    const raised = {
      ...resumed,
      maxAgentRuns: state.maxAgentRuns + (event.addRuns ?? 0),
      maxMs: state.maxMs + (event.addHours ?? 0) * HOUR,
    };
    return limitReached(raised) ? state : raised;
  }
  return resumed;
}

export function step(state: RunState, event: Event): RunState {
  const require = (...phases: Phase[]) => {
    if (!phases.includes(state.phase)) throw new InvalidTransition(`'${event.type}' while ${state.phase}`);
  };
  switch (event.type) {
    case 'defined':
      require('defining');
      return { ...state, phase: 'awaiting-approval', note: null };
    case 'approved':
      require('awaiting-approval');
      return { ...state, phase: 'building', note: null };
    case 'redefine':
      require('awaiting-approval', 'building', 'verifying', 'escalated');
      return { ...state, phase: 'defining', note: event.note, results: [], escalation: null };
    case 'asked':
      require(phaseOf[event.role]);
      return escalate(state, event.role, event.role === 'builder' ? 'blocked' : 'question', event.question);
    case 'built':
      require('building');
      return {
        ...state, phase: 'verifying', builds: state.builds + 1,
        commit: event.commit, builderVendor: event.vendor, results: [], note: null,
      };
    case 'buildFailed':
      require('building');
      return afterFailure({ ...state, builds: state.builds + 1, results: [] }, event.report);
    case 'verified':
      require('verifying');
      return judged(state, event.results, event.report);
    case 'noTool':
      require(phaseOf[event.role]);
      return escalate(state, event.role, 'no-tool', `No tool could do the ${event.role} run: ${event.reason}`);
    case 'limit':
      require(phaseOf[event.role]);
      return escalate(state, event.role, 'limit', `Stopped: ${event.reason}. How much more may I use?`);
    case 'answered':
      require('escalated');
      return answered(state, event);
  }
}
