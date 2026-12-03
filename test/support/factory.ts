// A process that stands in for a factory holding a run: a script run as `node <script> <command> run`.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function standIn(runDir: string, over: { command?: string; stubborn?: boolean; other?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'df-cli-'));
  const code = `${over.stubborn ? "process.on('SIGTERM', () => {});" : ''}
console.log('up'); setTimeout(() => {}, 60_000);`;
  const cli = join(home, 'cli.mjs'), other = join(home, 'other.mjs');
  writeFileSync(cli, code); writeFileSync(other, code);
  // Run by a relative path from its own folder, as `npm`-less use of the factory does.
  const child = spawn(process.execPath, [over.other ? 'other.mjs' : 'cli.mjs', over.command ?? 'run', 'x'],
    { cwd: home, stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise<string | null>((resolve) => child.once('exit', (_, signal) => resolve(signal)));
  await new Promise((resolve) => child.stdout.once('data', resolve));
  writeFileSync(join(runDir, 'lock'), String(child.pid));
  return { cli, child, ended, alive: () => child.exitCode === null && child.signalCode === null };
}
