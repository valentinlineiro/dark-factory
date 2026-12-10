// One process changes a run at a time: the terminal and the page cannot both act on it.
import { linkSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export class RunBusy extends Error {}

/** When the process started, in clock ticks since boot: with its number, it names one process for good. */
function startOf(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null;
  } catch { return null; } // no /proc: the number alone has to do
}

const content = (dir: string): string | null => {
  try { return readFileSync(join(dir, 'lock'), 'utf8'); } catch { return null; }
};
const parse = (text: string | null) => {
  const [pid, start] = (text ?? '').split(':');
  return { pid: Number(pid) || null, start: start || null };
};

/** Whether the process a lock names is still the one that took it, not a later one with the same number. */
function alive(text: string | null): number | null {
  const { pid, start } = parse(text);
  if (!pid) return null;
  try { process.kill(pid, 0); } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' ? pid : null; }
  return start && startOf(pid) !== null && startOf(pid) !== start ? null : pid;
}

/** The live process holding the run, if any. A killed one leaves a file that holds nothing. */
export const holder = (dir: string): number | null => alive(content(dir));

/** Takes the run; the result gives it back. */
export function takeLock(dir: string): () => void {
  const path = join(dir, 'lock');
  const mine = `${process.pid}:${startOf(process.pid) ?? ''}`;
  const write = () => writeFileSync(path, mine, { flag: 'wx' });
  try { write(); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const seen = content(dir), pid = alive(seen);
    if (pid) throw new RunBusy(`the run is busy: process ${pid} holds it`);
    // Two takers of a dead lock: only one rename finds the file. If it moved a lock that is not the dead one
    // (a live taker got in between), the lock goes back and this taker is told the run is busy.
    const aside = `${path}.${process.pid}.old`;
    try { renameSync(path, aside); } catch (r) { if ((r as NodeJS.ErrnoException).code === 'ENOENT') throw new RunBusy('the run is busy: another process is taking it'); throw r; }
    const moved = readFileSync(aside, 'utf8');
    if (moved !== seen) {
      try { linkSync(aside, path); } catch { /* someone else has it now: still busy */ }
      rmSync(aside, { force: true });
      throw new RunBusy(`the run is busy: process ${parse(moved).pid} holds it`);
    }
    rmSync(aside, { force: true });
    try { write(); } catch (w) {
      if ((w as NodeJS.ErrnoException).code === 'EEXIST') throw new RunBusy('the run is busy: another process is taking it');
      throw w;
    }
  }
  return () => { if (parse(content(dir)).pid === process.pid) rmSync(path, { force: true }); };
}

// The commands that hold a run. `ui` is the factory too, and holds none.
const HOLDING = ['new', 'approve', 'run', 'answer', 'fix-test', 'ship', 'rollback', 'verdict'];

const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };

/**
 * Whether this process is `cli` working on this run: a lock's number can have been reused. `new` has no
 * run id among its arguments, so it is taken for any run's. The factory runs as this user, so a process
 * that may not be looked at is not the factory.
 */
function isFactoryOn(pid: number, cli: string, id: string): boolean {
  try {
    const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    const cwd = readlinkSync(`/proc/${pid}/cwd`);
    const at = args.findIndex((arg) => real(resolve(cwd, arg)) === real(cli));
    const given = args.slice(at + 1);
    return at !== -1 && given.some((a) => HOLDING.includes(a)) && (given.includes(id) || given.includes('new'));
  } catch (e) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes((e as NodeJS.ErrnoException).code!)) return false;
    throw e;
  }
}

/** A zombie has ended: only its parent has not noticed yet. */
function running(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat[stat.lastIndexOf(')') + 2] !== 'Z';
  } catch { return false; }
}

async function goneWithin(pid: number, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (running(pid)) {
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
  return true;
}

/** Ends the factory process holding the run, if one does, and frees the run. Nothing else is ever ended. */
export async function endHolder(dir: string, cli: string, graceMs = 5000): Promise<void> {
  const pid = holder(dir);
  if (!pid) return;
  if (isFactoryOn(pid, cli, basename(dir))) {
    process.kill(pid, 'SIGTERM');
    if (!await goneWithin(pid, graceMs)) {
      process.kill(pid, 'SIGKILL');
      if (!await goneWithin(pid, graceMs)) throw new RunBusy(`process ${pid} would not end`);
    }
  }
  if (parse(content(dir)).pid === pid) rmSync(join(dir, 'lock'), { force: true });
}
