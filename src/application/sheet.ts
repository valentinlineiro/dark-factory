// A run folder as the page shows it. Reads only; nothing is filled in that the run did not record.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { holder } from '../adapters/lock.ts';
import { loadState, readOutput, runDir, UnsafePath } from '../adapters/store.ts';
import { parseCriteria } from '../domain/criteria.ts';
import type { RunState, Status } from '../domain/run.ts';
import { needOf, type Need } from './inbox.ts';

export interface Row {
  id: string; project: string; goal: string; need: Need | null; busy: boolean;
  since: string; progress: string | null; aside: boolean; error?: string;
}
export interface Sheet extends Row {
  version: string; phase: string; stopKind: string | null; question: string | null;
  confidence: number | null; threshold: number | null; commit: string | null; pushed: string | null;
  branch: string | null; done: string | null; sketch: string | null; rehearsal: string | null; diff: string | null;
  criteria: { id: number; kind: string; text: string; status: Status | null; evidence: string | null }[];
  attack: { notes: string; protected: string[]; confidence: number | null } | null;
  shots: { viewport: string; name: string }[]; output: string | null; failed: string | null;
}

const VIEWPORTS = ['ipad', 'phone'];
const SHOTS = ['out', 'verify', 'results', 'shots'];

/** A file in the run folder, or null: links and anything unreadable count as absent. */
const text = (dir: string, path: string): string | null => {
  try { return readOutput(dir, path).slice(0, 200_000); } catch { return null; }
};
const json = <T>(dir: string, path: string): T | null => {
  try { return JSON.parse(readOutput(dir, path)); } catch { return null; }
};
const entries = (dir: string): any[] => (text(dir, 'log.jsonl') ?? '').split('\n').flatMap((line) => {
  try { return line ? [JSON.parse(line)] : []; } catch { return []; } // a half-written last line
});

/** The path of a screenshot, refusing anything that is not a regular .png reached without links. */
export function shotPath(dir: string, viewport: string, name: string): string {
  if (!VIEWPORTS.includes(viewport) || !/^[\w][\w.-]*\.png$/.test(name)) throw new UnsafePath(`${viewport}/${name}`);
  let path = dir;
  for (const part of [...SHOTS, viewport, name]) {
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw new UnsafePath(`symlink: ${path}`);
  }
  if (!lstatSync(path).isFile()) throw new UnsafePath(`not a file: ${path}`);
  return path;
}

const shots = (dir: string) => VIEWPORTS.flatMap((viewport) => {
  try {
    return readdirSync(join(dir, ...SHOTS, viewport)).sort().flatMap((name) => {
      try { shotPath(dir, viewport, name); return [{ viewport, name }]; } catch { return []; }
    });
  } catch { return []; }
});

function row(dir: string): Row {
  const id = basename(dir), busy = holder(dir) !== null, log = entries(dir);
  const base = {
    id, busy, aside: existsSync(join(dir, 'aside')), since: log.at(-1)?.at ?? '',
    progress: text(dir, 'progress.log')?.trim().split('\n').at(-1) || null,
  };
  try {
    const state: RunState = loadState(dir);
    return { ...base, project: basename(state.repo), goal: state.goal, need: needOf(state, log, busy) };
  } catch (error) {
    // A new run has no state while today's tests are measured.
    return { ...base, project: '', goal: '', need: null, ...(busy ? {} : { error: (error as Error).message }) };
  }
}

/** Every run, longest waiting first. */
export function rows(root: string): Row[] {
  let names: string[] = [];
  try {
    names = readdirSync(join(root, 'runs'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch { /* no runs yet */ }
  return names.map((name) => row(join(root, 'runs', name)))
    .sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id));
}

export function sheet(root: string, id: string): Sheet {
  const dir = runDir(root, id);
  const listed = row(dir);
  const state: RunState = loadState(dir);
  const log = entries(dir);
  const from = existsSync(join(dir, 'frozen')) ? 'frozen' : 'done';
  let criteria: Sheet['criteria'] = [];
  try {
    criteria = parseCriteria(json(dir, `${from}/criteria.json`)).map(({ id, kind, text }) => {
      const result = state.results.find((r) => r.id === id);
      return { id, kind, text, status: result?.status ?? null, evidence: result?.evidence ?? null };
    });
  } catch { /* none written yet */ }
  const attacked = log.findLast((e) => e.event?.type === 'attacked')?.event;
  const action = json<{ action: string; code: number }>(dir, 'action.json');
  const version = createHash('sha256')
    .update(['state.json', 'done/done.md', 'test-fix.diff'].map((path) => text(dir, path) ?? '').join('\0')).digest('hex');
  return {
    ...listed, version, phase: state.phase, stopKind: state.escalation?.kind ?? null,
    question: state.escalation?.question ?? null, confidence: state.confidence, threshold: state.threshold,
    commit: state.commit, pushed: state.pushed,
    branch: json<{ ship?: { branch: string } }>(dir, 'project.json')?.ship?.branch ?? null,
    done: text(dir, `${from}/done.md`), sketch: text(dir, `${from}/sketch.md`), rehearsal: text(dir, 'rehearsal.md'),
    diff: state.escalation?.kind === 'faulty-test' ? text(dir, 'test-fix.diff') : null,
    criteria, attack: attacked ? { notes: attacked.notes, protected: attacked.protected, confidence: attacked.confidence } : null,
    shots: shots(dir), output: text(dir, 'console.log')?.slice(-4000) ?? null,
    failed: action && action.code !== 0 ? action.action : null,
  };
}

/** Hides a run from the waiting list, or brings it back. The run itself is untouched. */
export function setAside(root: string, id: string, aside: boolean): void {
  const marker = join(runDir(root, id), 'aside');
  if (aside) writeFileSync(marker, '');
  else rmSync(marker, { force: true });
}
