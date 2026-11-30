// Host-side git. Only ever on repositories no container can write to.
import { execFileSync } from 'node:child_process';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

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
