// Where the factory keeps what is yours: runs, records, logins, projects, settings. The checkout holds only code.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { holder } from './lock.ts';

/** What one person's use of the factory leaves behind, and `migrate` moves out of a checkout. */
const DATA = ['runs', 'records', 'logins'];

/**
 * $FACTORY_HOME; else the checkout itself while it still holds data (how it used to work: `factory migrate` moves
 * it out); else ~/.dark-factory.
 */
export function factoryHome(code: string, env: NodeJS.ProcessEnv = process.env, user = homedir()): string {
  if (env.FACTORY_HOME) return resolve(env.FACTORY_HOME);
  if (DATA.some((d) => existsSync(join(code, d)))) return code;
  return join(user, '.dark-factory');
}

/** The settings the user keeps in their home, else the ones shipped with the code. */
export function settingsFile(code: string, home: string): string {
  const own = join(home, 'settings/tools.json');
  return existsSync(own) ? own : join(code, 'settings/tools.json');
}

/** Where a project's repository is: its `repo` setting (`~/` and relative to the home allowed), else beside the checkout. */
export function repoOf(home: string, code: string, name: string, user = homedir()): string {
  let repo: unknown;
  try { repo = JSON.parse(readFileSync(join(home, 'projects', `${name}.json`), 'utf8')).repo; } catch { /* no file, or not JSON */ }
  if (typeof repo !== 'string' || !repo) return join(resolve(code, '..'), name);
  return repo.startsWith('~/') ? join(user, repo.slice(2)) : resolve(home, repo);
}

/**
 * Moves what a checkout accumulated (runs, records, logins) into `home`, and copies the project files. Refuses
 * while anything holds a run, or when `home` already has any of it, so nothing is overwritten or half moved.
 */
export function migrate(code: string, home: string): string[] {
  if (resolve(code) === resolve(home)) throw new Error(`the data is already in ${home}`);
  const present = DATA.filter((d) => existsSync(join(code, d)));
  if (!present.length) throw new Error(`nothing to move: ${code} holds no runs, records or logins`);
  for (const d of [...DATA, 'projects']) if (existsSync(join(home, d)) && readdirSync(join(home, d)).length)
    throw new Error(`${join(home, d)} already has files: refusing to mix them with the checkout's`);
  if (existsSync(join(code, 'runs')))
    for (const id of readdirSync(join(code, 'runs'))) if (holder(join(code, 'runs', id)) !== null)
      throw new Error(`run ${id} is being worked on: let it finish, or stop it, first`);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const moved: string[] = [];
  try {
    for (const d of present) {
      rmSync(join(home, d), { recursive: true, force: true }); // an empty folder from an earlier try
      renameSync(join(code, d), join(home, d));
      moved.push(d);
    }
  } catch (error) {
    for (const d of moved) renameSync(join(home, d), join(code, d)); // all or nothing
    throw new Error(`could not move ${present[moved.length]} (is ${home} on another disk?): ${(error as Error).message}`);
  }
  if (existsSync(join(code, 'projects'))) cpSync(join(code, 'projects'), join(home, 'projects'), { recursive: true });
  return [...moved, ...(existsSync(join(home, 'projects')) ? ['projects (copied)'] : [])];
}

/** The folder of one tool's login and every folder above it up to the data home, private to the user (the login is a credential). */
export function privateLoginDir(dir: string): void {
  for (const d of [dirname(dirname(dir)), dirname(dir), dir]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
}
