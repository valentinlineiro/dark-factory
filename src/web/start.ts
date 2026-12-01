// Runs a command as its own process: it goes on if the page's server stops.
import { spawn } from 'node:child_process';
import { closeSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDir } from '../adapters/store.ts';
import type { Start } from './server.ts';

export const starter = (root: string): Start => (id, action, args, exit) => {
  const dir = runDir(root, id);
  rmSync(join(dir, 'action.json'), { force: true });
  const log = openSync(join(dir, 'console.log'), 'a');
  let child;
  try {
    child = spawn(process.execPath, [join(root, 'src/cli.ts'), ...args], { cwd: root, detached: true, stdio: ['ignore', log, log] });
  } finally { closeSync(log); }
  const ended = (code: number) => {
    writeFileSync(join(dir, 'action.json'), JSON.stringify({ action, code }));
    exit();
  };
  child.once('error', () => ended(1));
  child.once('exit', (code) => ended(code ?? 1));
  child.unref();
};
