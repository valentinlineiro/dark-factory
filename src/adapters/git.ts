// Host-side git. Only ever on repositories no container can write to.
import { execFileSync } from 'node:child_process';
import type { Change } from '../domain/ship.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 50_000_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function head(repo: string): { commit: string; dirty: boolean } {
  return { commit: git(repo, 'rev-parse', 'HEAD'), dirty: git(repo, 'status', '--porcelain') !== '' };
}

export function cloneAt(repo: string, commit: string, dest: string): void {
  git(repo, 'clone', '-q', '--no-local', '--no-checkout', repo, dest);
  git(dest, 'checkout', '-q', '-B', 'work', commit);
}

/** Adds the bundle's HEAD as a branch. No force: other history under that name is refused. */
export function fetchBundle(repo: string, bundle: string, branch: string): void {
  if (!/^factory\/[\w][\w.-]*$/.test(branch)) throw new Error(`refusing branch name: ${branch}`);
  git(repo, 'fetch', '-q', '--no-tags', bundle, `HEAD:refs/heads/${branch}`);
}

/** Host-owned copy: no container ever mounts it, so host git is safe here. */
export function bareClone(repo: string, dest: string): void {
  git(repo, 'clone', '-q', '--bare', '--no-local', repo, dest);
}

export function fetchCandidate(bare: string, bundle: string): string {
  git(bare, 'fetch', '-q', '--no-tags', bundle, '+HEAD:refs/heads/candidate');
  return git(bare, 'rev-parse', 'refs/heads/candidate');
}

/** Path to content, for files ending in one of the suffixes, as of a commit. */
export function readFiles(bare: string, commit: string, suffixes: string[]): Record<string, string> {
  const paths = git(bare, 'ls-tree', '-r', '-z', '--name-only', commit).split('\0')
    .filter((p) => p && suffixes.some((s) => p.endsWith(s)));
  return Object.fromEntries(paths.map((p) => [p, git(bare, 'cat-file', 'blob', `${commit}:${p}`)]));
}

export function diff(bare: string, from: string, to: string): string {
  return git(bare, 'diff', '--no-ext-diff', '--no-textconv', from, to);
}

export function changedPaths(bare: string, from: string, to: string): string[] {
  return git(bare, 'diff', '--name-only', '-z', from, to).split('\0').filter(Boolean);
}

export function changes(bare: string, from: string, to: string): Change[] {
  const diffZ = (format: string) => git(bare, 'diff', format, '-z', '--no-renames', '--no-textconv', from, to).split('\0');
  const binary = new Set(diffZ('--numstat').filter((l) => l.startsWith('-\t-\t')).map((l) => l.slice(4)));
  const raw = diffZ('--raw'); // pairs: ":oldmode newmode oldsha newsha status", path
  const found: Change[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode, , , status] = raw[i].split(' ');
    const path = raw[i + 1];
    found.push({ path, added: status === 'A', binary: binary.has(path), special: mode === '120000' || mode === '160000' });
  }
  return found;
}
