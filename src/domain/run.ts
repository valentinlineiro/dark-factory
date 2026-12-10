// What happens next in a run. Pure: no files, containers or agents.

export type Role = 'definer' | 'builder' | 'judge' | 'attacker';
export type Phase = 'defining' | 'awaiting-approval' | 'building' | 'verifying' | 'preview' | 'escalated'
  | 'fixing' | 'attacking' | 'shipping' | 'shipped' | 'reverted' | 'stopped';
export type Status = 'pass' | 'fail' | 'unsure';

export interface Limits { builds: number; agentRuns: number; hours: number }
export interface CriterionResult { id: number; status: Status; evidence: string; ruledByUser?: boolean }
export interface Escalation {
  stuck: Role | 'ship';
  kind: 'question' | 'blocked' | 'builds' | 'unsure' | 'limit' | 'no-tool' | 'protected' | 'confidence' | 'ship' | 'faulty-test' | 'fix-refused';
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
  fault: string | null; // why a locked test is thought faulty; never part of note, which the builder reads
  threshold: number | null; // null: this project does not ship
  confidence: number | null;
  pushed: string | null; // the commit sent to the remote, recorded before pushing
  sent: boolean; // the remote accepted it
  decidedBy: 'factory' | 'user' | null;
}
export type Event =
  | { type: 'defined' }
  | { type: 'approved' }
  | { type: 'stop' }
  | { type: 'redefine'; note: string }
  | { type: 'asked'; role: Role; question: string }
  | { type: 'built'; commit: string; vendor: string }
  | { type: 'buildFailed'; report: string }
  | { type: 'verified'; results: CriterionResult[]; report: string }
  | { type: 'suspect'; fault: string; results?: CriterionResult[]; report?: string }
  | { type: 'fixProposed'; question: string }
  | { type: 'fixRefused'; reason: string }
  | { type: 'fixApproved' }
  | { type: 'recheck' }
  | { type: 'noTool'; role: Role; reason: string }
  | { type: 'limit'; role: Role; reason: string }
  | { type: 'answered'; text: string; addRuns?: number; addHours?: number; rulings?: Record<number, 'pass' | 'fail'> }
  | { type: 'attacked'; proven: string | null; protected: string[]; confidence: number | null; attacked: boolean; notes: string; earned: boolean }
  | { type: 'forceShip'; threshold?: number } // threshold: only for a preview, which has none
  | { type: 'pushing'; commit: string }
  | { type: 'sent' }
  | { type: 'shipped' }
  | { type: 'shipFailed'; reason: string }
  | { type: 'rolledBack'; reason: string };

export class InvalidTransition extends Error {}

const HOUR = 3_600_000;
const phaseOf: Record<Role, Phase> = { definer: 'defining', builder: 'building', judge: 'verifying', attacker: 'attacking' };

export function newRun(id: string, goal: string, repo: string, baseCommit: string, limits: Limits,
  threshold: number | null = null): RunState {
  return {
    id, goal, repo, baseCommit, phase: 'defining',
    builds: 0, buildAllowance: limits.builds, agentRuns: 0, maxAgentRuns: limits.agentRuns,
    activeMs: 0, maxMs: limits.hours * HOUR,
    commit: null, builderVendor: null, results: [], note: null, escalation: null,
    fault: null, threshold, confidence: null, pushed: null, sent: false, decidedBy: null,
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

const findings = (results: CriterionResult[]) =>
  results.filter((r) => r.status !== 'pass').map((r) => `criterion ${r.id} ${r.status}: ${r.evidence}`);

function escalate(state: RunState, stuck: Escalation['stuck'], kind: Escalation['kind'], question: string): RunState {
  const progress = `${state.builds} build(s), ${state.agentRuns} agent run(s)` +
    (state.commit ? `, last commit ${state.commit}` : '');
  return { ...state, phase: 'escalated', escalation: { stuck, kind, question, progress } };
}

function afterFailure(state: RunState, report: string): RunState {
  const next = { ...state, note: report };
  if (next.builds < next.buildAllowance) return { ...next, phase: 'building', escalation: null };
  // The judge's words are for the user only: they are not part of the note the builder gets.
  const found = findings(next.results);
  return escalate(next, 'builder', 'builds', `${next.builds} builds failed. Last report:\n${report}` +
    (found.length ? `\n\nWhat the checks found:\n${found.join('\n')}` : ''));
}

function judged(state: RunState, results: CriterionResult[], report: string): RunState {
  const next = { ...state, results };
  if (results.some((r) => r.status === 'fail')) return afterFailure(next, report);
  const unsure = results.filter((r) => r.status === 'unsure');
  if (results.length > 0 && unsure.length === 0)
    return { ...next, phase: next.threshold === null ? 'preview' : 'attacking', escalation: null, note: null };
  const list = unsure.map((r) => `criterion ${r.id}: ${r.evidence}`).join('\n') || 'nothing was checked';
  return escalate({ ...next, note: report }, 'judge', 'unsure', `Pass or fail?\n${list}`);
}

export const PROOF = 3; // ponytail: a count, not a statistic; raise it as the record grows

function decide(state: RunState, event: Event & { type: 'attacked' }): RunState {
  const next = { ...state, confidence: event.confidence };
  if (event.proven !== null) return afterFailure(next, event.proven);
  const enough = event.confidence !== null && event.confidence >= next.threshold!;
  if (event.protected.length === 0 && event.attacked && enough && event.earned)
    return { ...next, phase: 'shipping', decidedBy: 'factory', escalation: null, note: null };
  const question = [
    `Ship this? Confidence: ${event.confidence ?? 'none'} (threshold ${next.threshold}).`,
    ...(event.protected.length ? [`Protected files changed: ${event.protected.join(', ')}`] : []),
    ...(event.attacked ? [] : ['No attack test ran, so the change has not been attacked.']),
    ...(event.earned ? [] : [`This project has not yet earned unattended shipping: ${PROOF} confirmed yes verdicts at or above the threshold, and none that failed, are needed.`]),
    event.notes,
    ...findings(next.results),
  ].filter(Boolean).join('\n');
  return escalate(next, 'attacker', event.protected.length ? 'protected' : 'confidence', question);
}

/** A stop where only the user's yes is missing: a build out of attempts counts when every check passed. */
export const awaitsShipDecision = ({ escalation, results }: RunState): boolean =>
  escalation?.kind === 'protected' || escalation?.kind === 'confidence' ||
  (escalation?.kind === 'builds' && results.length > 0 && results.every((r) => r.status === 'pass'));

function answered(state: RunState, event: Event & { type: 'answered' }): RunState {
  const { stuck, kind } = state.escalation!;
  if (stuck === 'ship') throw new InvalidTransition('shipping stopped: only `factory ship` can resume it');
  const note = [state.note, `The user says: ${event.text}`].filter(Boolean).join('\n\n');
  const resumed: RunState = { ...state, note, phase: phaseOf[stuck], escalation: null };
  if (kind === 'faulty-test' || kind === 'fix-refused') {
    if (event.rulings) throw new InvalidTransition('nothing here is waiting for a ruling');
    return {
      ...resumed, phase: 'building', fault: null, buildAllowance: Math.max(state.buildAllowance, state.builds + 1),
      maxAgentRuns: state.maxAgentRuns + (event.addRuns ?? 0), maxMs: state.maxMs + (event.addHours ?? 0) * HOUR,
    };
  }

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
  if (kind === 'protected' || kind === 'confidence')
    return { ...resumed, phase: 'building', buildAllowance: Math.max(state.buildAllowance, state.builds + 1) };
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
    case 'stop':
      // Halfway through a push nobody knows what the remote has: shipping is finished or rolled back, not dropped.
      if (state.phase === 'shipping' || state.escalation?.stuck === 'ship' ||
        (state.pushed && !['shipped', 'reverted'].includes(state.phase)))
        throw new InvalidTransition('this run is shipping: use `factory ship` to finish it, or `factory rollback` after a push');
      require('defining', 'awaiting-approval', 'building', 'verifying', 'fixing', 'attacking', 'escalated');
      return { ...state, phase: 'stopped', escalation: null };
    case 'redefine':
      require('awaiting-approval', 'building', 'verifying', 'fixing', 'attacking', 'escalated');
      if (state.pushed) throw new InvalidTransition('this run has already pushed');
      return { ...state, phase: 'defining', note: event.note, results: [], fault: null, escalation: null };
    case 'suspect':
      if (event.results) {
        require('verifying');
        return { ...state, phase: 'fixing', results: event.results, note: event.report ?? null, fault: event.fault };
      }
      require('escalated');
      if (!state.commit || state.pushed || state.escalation!.stuck === 'ship')
        throw new InvalidTransition('there is no unshipped build to recheck');
      // Otherwise a redefinition the user asked for would be dropped and the old criteria passed.
      if (state.escalation!.stuck === 'definer' && !['faulty-test', 'fix-refused'].includes(state.escalation!.kind))
        throw new InvalidTransition('the definition of done is being rewritten: answer that first');
      return { ...state, phase: 'fixing', fault: event.fault, escalation: null };
    case 'fixProposed':
      require('fixing');
      return escalate(state, 'definer', 'faulty-test', event.question);
    case 'fixRefused':
      require('fixing');
      return escalate(state, 'definer', 'fix-refused', `No usable fix for the suspected test: ${event.reason}\n\n${state.fault}`);
    case 'recheck':
      // The build that is there gets checked again: for a stop the build did not cause.
      require('escalated');
      if (state.escalation!.kind !== 'builds' || !state.commit || state.pushed) throw new InvalidTransition('there is no failed build to recheck');
      return { ...state, phase: 'verifying', results: [], escalation: null };
    case 'fixApproved':
      require('escalated');
      if (state.escalation!.kind !== 'faulty-test') throw new InvalidTransition('no fix is waiting for approval');
      return { ...state, phase: 'verifying', results: [], note: null, fault: null, escalation: null };
    case 'asked':
      require(phaseOf[event.role]);
      return escalate(state, event.role, event.role === 'builder' ? 'blocked' : 'question', event.question);
    case 'built':
      require('building');
      return {
        ...state, phase: 'verifying', builds: state.builds + 1,
        commit: event.commit, builderVendor: event.vendor, results: [], note: null, confidence: null,
      };
    case 'buildFailed': {
      require('building');
      // Nothing new was made: the last check's findings still stand, and the next builder needs them.
      const report = state.note?.includes(event.report) ? state.note
        : [state.note, event.report].filter(Boolean).join('\n\n');
      return afterFailure({ ...state, builds: state.builds + 1 }, report);
    }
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
    case 'attacked':
      require('attacking');
      return decide(state, event);
    case 'forceShip':
      if (state.phase === 'preview' && event.threshold !== undefined)
        return { ...state, phase: 'shipping', decidedBy: 'user', threshold: event.threshold };
      require('escalated');
      if (!awaitsShipDecision(state) && state.escalation!.kind !== 'ship') throw new InvalidTransition('nothing here is waiting to ship');
      return { ...state, phase: 'shipping', decidedBy: 'user', escalation: null };
    case 'pushing':
      require('shipping');
      return { ...state, pushed: event.commit };
    case 'sent':
      require('shipping');
      return { ...state, sent: true };
    case 'shipped':
      require('shipping');
      return { ...state, phase: 'shipped' };
    case 'shipFailed':
      if (state.escalation?.kind !== 'ship') require('shipping', 'shipped');
      return escalate(state, 'ship', 'ship', event.reason);
    case 'rolledBack':
      if (state.escalation?.kind !== 'ship' || !state.pushed) require('shipping', 'shipped');
      return { ...state, phase: 'reverted', note: event.reason, escalation: null };
  }
}
