// One process changes a run at a time: the terminal and the page cannot both act on it.
import { readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export class RunBusy extends Error {}

const written = (dir: string): number | null => {
  try { return Number(readFileSync(join(dir, 'lock'), 'utf8')) || null; } catch { return null; }
};

/** The live process holding the run, if any. A killed one leaves a file that holds nothing. */
export function holder(dir: string): number | null {
  const pid = written(dir);
  if (!pid) return null;
  try { process.kill(pid, 0); return pid; } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM' ? pid : null;
  }
}

/** Takes the run; the result gives it back. */
export function takeLock(dir: string): () => void {
  const path = join(dir, 'lock');
  const write = () => writeFileSync(path, String(process.pid), { flag: 'wx' });
  try { write(); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const pid = holder(dir);
    if (pid) throw new RunBusy(`the run is busy: process ${pid} holds it`);
    // ponytail: two takers of a dead lock can race, and a reused pid looks alive; use flock if it ever bites.
    rmSync(path, { force: true });
    write();
  }
  return () => { if (written(dir) === process.pid) rmSync(path, { force: true }); };
}

// The commands that hold a run. `ui` is the factory too, and holds none.
const HOLDING = ['new', 'approve', 'run', 'answer', 'fix-test', 'ship', 'rollback', 'verdict'];

const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };

/** Whether this process is `cli` running one of those commands: a lock's number can have been reused. */
function isFactory(pid: number, cli: string): boolean {
  try {
    const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    const cwd = readlinkSync(`/proc/${pid}/cwd`);
    return args.some((arg, i) => HOLDING.includes(args[i + 1]!) && real(resolve(cwd, arg)) === real(cli));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; // gone meanwhile
    throw e; // not ours to look at: better to stop here than to guess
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
  if (isFactory(pid, cli)) {
    process.kill(pid, 'SIGTERM');
    if (!await goneWithin(pid, graceMs)) {
      process.kill(pid, 'SIGKILL');
      if (!await goneWithin(pid, graceMs)) throw new RunBusy(`process ${pid} would not end`);
    }
  }
  if (written(dir) === pid) rmSync(join(dir, 'lock'), { force: true });
}
