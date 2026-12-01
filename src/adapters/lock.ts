// One process changes a run at a time: the terminal and the page cannot both act on it.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
