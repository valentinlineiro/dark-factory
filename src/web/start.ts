// Runs a command as its own process: it goes on if the page's server stops.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDir } from '../adapters/store.ts';
import type { Begin, Start } from './server.ts';

export const starter = (root: string, code: string): Start => (id, action, args, exit) => {
  const dir = runDir(root, id);
  rmSync(join(dir, 'action.json'), { force: true });
  const log = openSync(join(dir, 'console.log'), 'a');
  let child;
  try {
    child = spawn(process.execPath, [join(code, 'src/cli.ts'), ...args], { cwd: root, env: { ...process.env, FACTORY_HOME: root }, detached: true, stdio: ['ignore', log, log] });
  } finally { closeSync(log); }
  const ended = (code: number) => {
    writeFileSync(join(dir, 'action.json'), JSON.stringify({ action, code }));
    exit();
  };
  child.once('error', () => ended(1));
  child.once('exit', (code) => ended(code ?? 1));
  child.unref();
};

/** `factory new`: the run's folder does not exist yet, so its output goes to runs/new.log. */
export const beginner = (root: string, code: string): Begin => (args) => {
  mkdirSync(join(root, 'runs'), { recursive: true });
  const log = openSync(join(root, 'runs', 'new.log'), 'a');
  try {
    const child = spawn(process.execPath, [join(code, 'src/cli.ts'), ...args], { cwd: root, env: { ...process.env, FACTORY_HOME: root }, detached: true, stdio: ['ignore', log, log] });
    child.on('error', () => {});
    child.unref();
  } finally { closeSync(log); }
};
