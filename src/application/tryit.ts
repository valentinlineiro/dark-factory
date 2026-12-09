// Try the build: serve a run's commit in a container, reachable from this PC only.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { cloneAt } from '../adapters/git.ts';
import { loadState } from '../adapters/store.ts';
import type { RunContainer } from '../adapters/docker.ts';
import type { Project } from './verify.ts';

/** One build at a time: starting another replaces it, and they share the project's port. */
export const TRY_CONTAINER = 'df-try';
const marker = (root: string) => join(root, 'runs', 'try.json');

export const trying = (root: string): { id: string; url: string } | null => {
  try { return JSON.parse(readFileSync(marker(root), 'utf8')); } catch { return null; }
};

export interface TryDeps { root: string; run: RunContainer; remove: (name: string) => void; say: (m: string) => void }

export async function tryBuild(deps: TryDeps, dir: string): Promise<string> {
  const state = loadState(dir);
  if (!state.commit) throw new Error('this run has no build to try yet');
  const project: Project = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
  const port = new URL(project.url).port;
  if (!port) throw new Error(`the project's url has no port: ${project.url}`);
  untry(deps);
  const src = join(dir, 'try', 'src');
  rmSync(dirname(src), { recursive: true, force: true });
  mkdirSync(dirname(src), { recursive: true });
  cloneAt(join(dir, 'host.git'), state.commit, src); // host git on a copy no container has touched yet
  const mounts = [{ host: src, path: '/src', readOnly: false }];
  deps.say(`Installing ${state.commit.slice(0, 8)}…`);
  const install = await deps.run({ name: `${TRY_CONTAINER}-install`, argv: ['bash', '-c', project.install], mounts,
    workdir: '/src', timeoutMs: 1_800_000, ...(project.cpus ? { cpus: project.cpus } : {}) });
  if (install.code !== 0) throw new Error(`install failed:\n${install.stderr.slice(-1500) || install.stdout.slice(-1500)}`);
  const started = await deps.run({ name: TRY_CONTAINER, argv: ['bash', '-c', project.serve], mounts, workdir: '/src',
    timeoutMs: 86_400_000, detach: true, ports: [`127.0.0.1:${port}:${port}`] });
  if (started.code !== 0) throw new Error(`could not serve it (is port ${port} in use?):\n${started.stderr.slice(-1500)}`);
  const url = `${new URL(project.url).protocol}//127.0.0.1:${port}`;
  writeFileSync(marker(deps.root), JSON.stringify({ id: basename(dir), url }));
  deps.say(`Try it at ${url}`);
  return url;
}

export function untry(deps: Pick<TryDeps, 'root' | 'remove'>): void {
  deps.remove(TRY_CONTAINER);
  if (existsSync(marker(deps.root))) rmSync(marker(deps.root));
}
