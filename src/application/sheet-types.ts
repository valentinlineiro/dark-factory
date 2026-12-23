// What the server sends the page. No imports: the Angular app compiles this file too.
export type Need = 'approval' | 'answer' | 'ship' | 'test-fix' | 'stopped-ship' | 'verdict' | 'resume';
export type CriterionStatus = 'pass' | 'fail' | 'unsure';

export interface Row {
  id: string; project: string; goal: string; need: Need | null; busy: boolean;
  since: string; progress: string | null; aside: boolean; error?: string;
}
export interface Sheet extends Row {
  version: string; phase: string; stopKind: string | null; question: string | null;
  confidence: number | null; threshold: number | null; commit: string | null; pushed: string | null;
  branch: string | null; done: string | null; sketch: string | null; rehearsal: string | null; diff: string | null;
  criteria: { id: number; kind: string; text: string; status: CriterionStatus | null; evidence: string | null }[];
  attack: { notes: string; protected: string[]; confidence: number | null } | null;
  shots: { viewport: string; name: string }[]; output: string | null; failed: string | null;
  stoppable: boolean;
  /** The last lines of what the run printed while it worked (progress.log). */
  log: string | null;
  /** Whether the quota left covers the whole run, as the last readings say. Only on a run waiting for approval. */
  forecast?: ForecastView | null;
  /** Where this run's build is being served for the user to try, if it is. */
  trying: string | null;
}

/** What happened to shipped changes, by confidence band, and what each run cost the user. */
export interface RecordView {
  /** Clean ships: approved once, shipped with no further touch, confirmed yes. See PRODUCT.md. */
  star: { approved: number; clean: number; wrong: number; awaitingVerdict: number; unjudged: number };
  bands: { band: string; yes: number; no: number; rolledBack: number; unknown: number }[];
  runs: { id: string; project: string; phase: string; touches: number; afterApproval: number | null; activeMin: number }[];
}

/** The last quota reading of each tool, as the page shows it. `reserve`: percent of the week kept for the user; null before any reading. */
export interface QuotaView {
  reserve: number | null;
  tools: { tool: string; at: string; windows: { scope: string; window: string; left: number | null; resets: string | null }[]; signIn?: { from: string; to: string } }[];
}

/** The approval's quota check as the page can show it: from the last readings, not a new one (approving reads again). */
export interface ForecastView { fits: boolean; lines: string[]; /** The oldest reading it used, or null when there is none. */ readAt: string | null }

/** What `factory doctor` says without asking any model: the same answer the terminal prints. */
export interface HealthView {
  /** Why the image cannot be trusted (then nothing else is checked), or null. */
  image: string | null;
  tools: { tool: string; ready: boolean; detail: string }[];
  problems: string[];
  /** What the last quota readings said about a sign-in ending. */
  warnings: string[];
  /** A problem that stops every run, not just a missing fallback. */
  blocked: boolean;
}

/** This machine: which release is installed, whether a newer one exists, and whether the factory can work. */
export interface MachineView {
  /** null on a checkout that is not an installed release. */
  version: string | null;
  /** The newest published release, or null when it could not be asked (or there is no repository to ask). */
  latest: string | null;
  health: HealthView;
}
