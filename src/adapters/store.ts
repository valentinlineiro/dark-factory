// The run folder. Anything a container wrote is read through the safe readers.
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, join, normalize, sep } from 'node:path';
import type { RunState } from '../domain/run.ts';

export class UnsafePath extends Error {}

export function runDir(root: string, id: string): string {
  if (!/^[\w][\w.-]*$/.test(id)) throw new UnsafePath(`bad run id: ${id}`);
  return join(root, 'runs', id);
}

export function saveState(dir: string, state: RunState): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json.tmp'), JSON.stringify(state, null, 2));
  renameSync(join(dir, 'state.json.tmp'), join(dir, 'state.json'));
}

export function loadState(dir: string): RunState {
  return JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
}

export function log(dir: string, entry: { kind: string; [k: string]: unknown }): void {
  appendFileSync(join(dir, 'log.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}

export interface RunFiles { state: RunState; entries: any[]; handShipped: boolean }

const parsed = (text: string): any[] => { try { return [JSON.parse(text)]; } catch { return []; } };

/** Every run with a readable state. A killed factory can leave half a run, or half a log line. */
export function readRuns(root: string): RunFiles[] {
  const runs = join(root, 'runs');
  if (!existsSync(runs)) return [];
  return readdirSync(runs).sort().flatMap((id) => {
    const dir = join(runs, id);
    try {
      return [{ state: loadState(dir), entries: readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').flatMap(parsed),
        handShipped: existsSync(join(dir, 'shipped-by-hand')) }];
    } catch { return []; }
  });
}

/** Reads base/relative, refusing symlinks anywhere below base and anything but a regular file. */
export function readOutput(base: string, relative: string): string {
  const clean = normalize(relative);
  if (isAbsolute(clean) || clean.split(sep).includes('..')) throw new UnsafePath(relative);
  let path = base;
  for (const part of clean.split(sep)) {
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw new UnsafePath(`symlink: ${path}`);
  }
  if (!lstatSync(path).isFile()) throw new UnsafePath(`not a file: ${path}`);
  return readFileSync(path, 'utf8');
}

/** sha256 of every file below dir, keyed by relative path. */
export function hashTree(dir: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  const walk = (relative: string) => {
    for (const entry of readdirSync(join(dir, relative), { withFileTypes: true })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) hashes[child] = sha(join(dir, child));
      else throw new UnsafePath(`not a regular file: ${child}`);
    }
  };
  walk('');
  return hashes;
}

export const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

// The run folder's own files, so the steps that drive a run never touch the disk themselves.
const read = (dir: string, name: string) => readFileSync(join(dir, name), 'utf8');
export const runExists = (dir: string) => existsSync(dir);
export const makeRunDir = (dir: string) => { mkdirSync(dir, { recursive: true }); };
export const hasState = (dir: string) => existsSync(join(dir, 'state.json'));
export const readEscalation = (dir: string) => read(dir, 'escalation.md');
/** What the rehearsal found, or '' when there is none. */
export const readRehearsal = (dir: string) => existsSync(join(dir, 'rehearsal.md')) ? read(dir, 'rehearsal.md') : '';
export const readProjectFile = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'));
export const writeProject = (dir: string, settings: unknown) =>
  writeFileSync(join(dir, 'project.json'), JSON.stringify(settings, null, 2));
/** True when done.md is no longer what the definer wrote. */
export const doneEdited = (dir: string) => sha(join(dir, 'done/done.md')) !== read(dir, 'done.sha');

const lock = (dir: string) => writeFileSync(join(dir, 'frozen.json'), JSON.stringify(hashTree(join(dir, 'frozen'))));
/** Locks done/ as frozen/, with the hashes the build is checked against. */
export function freeze(dir: string): void {
  rmSync(join(dir, 'frozen'), { recursive: true, force: true });
  cpSync(join(dir, 'done'), join(dir, 'frozen'), { recursive: true });
  lock(dir);
}
/** Replaces the frozen tests with the approved proposal's. */
export function freezeTests(dir: string, proposal: string): void {
  rmSync(join(dir, 'frozen/tests'), { recursive: true, force: true });
  cpSync(join(proposal, 'tests'), join(dir, 'frozen/tests'), { recursive: true });
  lock(dir);
}
