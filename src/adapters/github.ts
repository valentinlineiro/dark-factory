// The only code that publishes. It runs on the host with the user's own git and gh logins (or a GitHub App's
// token, see github-app.ts), from the host-owned repository: no agent and no container ever has either.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { repoSlug, secretsExposure, shipRefusal } from '../domain/ship.ts';
import type { Auth } from './github-app.ts';

export type Deploy = 'pending' | 'success' | 'failure' | 'unknown';
export interface Remote {
  head(): string;
  /** One commit with the candidate's files on top of base: the builder's history is not published. */
  squash(base: string, candidate: string, message: string): string;
  revert(base: string, pushed: string, message: string): string;
  /** Whether head is a revert of pushed back to base. */
  reverts(head: string, base: string, pushed: string): boolean;
  push(commit: string): void;
  /** Throws when it cannot ask. */
  deploy(commit: string): Deploy;
}

const run = (file: string, args: string[], cwd?: string, extra: NodeJS.ProcessEnv = {}) => execFileSync(file, args,
  { cwd, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extra } }).trim();

/** What must hold before a run that may ship: returns where it would push. */
export function checkShip(repo: string, branch: string, base: string, acceptSecretsExposure = false, auth: Auth | null = null, refuse: (url: string) => string | null = shipRefusal, hosts: readonly string[] = ['github.com']): string {
  const url = run('git', ['remote', 'get-url', 'origin'], repo);
  const slug = repoSlug(url, hosts);
  if (!slug) throw new Error(`${repo}: origin is not on ${hosts.length === 1 && hosts[0] === 'github.com' ? 'GitHub' : hosts.join(' or ')}`);
  const refusal = refuse(url);
  if (refusal) throw new Error(`${repo}: ${refusal}`);
  let env: NodeJS.ProcessEnv = {};
  if (auth) { // app or forge token: asking for it is the check, and only https carries it
    if (!url.startsWith('https://')) throw new Error(`${repo}: origin must be an https url to use token authentication (it is ${url})`);
    env = auth(slug);
  } else try { run('gh', ['auth', 'status']); } catch { throw new Error('gh is not signed in: run `gh auth login`'); }
  if (run('git', ['ls-remote', url, `refs/heads/${branch}`], undefined, env).split('\t')[0] !== base)
    throw new Error(`${repo}: HEAD is not what origin's ${branch} has. Pull or push first.`);
  const exposed = acceptSecretsExposure ? [] : secretsExposure(workflows(repo, base));
  if (exposed.length) throw new Error(`${repo}: a deploy secret is beside code the change controls:\n${exposed.join('\n')}\n` +
    'Move the deploy into a job that runs none of it, or set ship.acceptSecretsExposure to true in the project file.');
  return url;
}

/**
 * Makes the factory's own clone of a shipping repository current, so a run starts from origin's head: clones it when
 * it is missing, else fast-forwards it. Never touches a clone that has work of its own, and never clones a repository
 * the registry does not name. `url` is needed only to clone.
 */
export function syncRepo(repo: string, branch: string, url: string | undefined, auth: Auth, refuse: (url: string) => string | null = shipRefusal, hosts: readonly string[] = ['github.com']): void {
  const cloning = !existsSync(repo);
  const origin = cloning ? url : run('git', ['remote', 'get-url', 'origin'], repo);
  if (!origin) throw new Error(`${repo} does not exist and the project file has no ship.url to clone it from`);
  const refusal = refuse(origin);
  if (refusal) throw new Error(`${repo}: ${refusal}`);
  const slug = repoSlug(origin, hosts);
  if (slug && !origin.startsWith('https://')) throw new Error(`${repo}: origin must be an https url to use token authentication (it is ${origin})`);
  const env = auth(slug ?? origin);
  if (cloning) {
    mkdirSync(dirname(repo), { recursive: true, mode: 0o700 });
    run('git', ['clone', '-q', '--branch', branch, origin, repo], undefined, env);
    return;
  }
  if (run('git', ['status', '--porcelain'], repo)) throw new Error(`${repo} has uncommitted changes: the factory does not update a clone with work in it`);
  const on = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], repo);
  if (on !== branch) throw new Error(`${repo} is on ${on}, not ${branch}: the factory does not move it`);
  run('git', ['fetch', '-q', 'origin', branch], repo, env);
  try { run('git', ['merge', '-q', '--ff-only', 'FETCH_HEAD'], repo); }
  catch { throw new Error(`${repo} has commits origin's ${branch} does not: the factory does not rewrite them`); }
}

/** The workflows as the commit has them: what would run if it were pushed. */
const workflows = (repo: string, commit: string): Record<string, string> => Object.fromEntries(
  run('git', ['ls-tree', '-r', '--name-only', commit, '.github/workflows'], repo).split('\n')
    .filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, run('git', ['show', `${commit}:${f}`], repo)]));

export function githubRemote(hostGit: string, url: string, branch: string, workflow: string, gh = 'gh', job = 'deploy', refuse: (url: string) => string | null = shipRefusal, auth: Auth | null = null): Remote {
  const env = () => (auth ? auth(repoSlug(url) ?? url) : {}); // asked each time: a token lasts an hour, a run can outlast it
  const git = (...args: string[]) => run('git', args, hostGit, env());
  const ref = `refs/heads/${branch}`;
  const repo = /github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/.exec(url)?.[1] ?? url;
  const commitTree = (of: string, parent: string, message: string) =>
    git('-c', 'user.name=dark-factory', '-c', 'user.email=factory@localhost',
      'commit-tree', `${of}^{tree}`, '-p', parent, '-m', message);
  return {
    head: () => git('ls-remote', url, ref).split('\t')[0],
    squash(base, candidate, message) {
      // The one place a new commit for publication is made, so a run that was started before the allowlist, or
      // whose project file was edited since, cannot push to a repository the owner keeps for themselves.
      // Resuming a recorded push and rolling back are not blocked: they undo or finish what the owner allowed.
      const refusal = refuse(url);
      if (refusal) throw new Error(refusal);
      return commitTree(candidate, base, message);
    },
    revert: (base, pushed, message) => commitTree(base, pushed, message),
    reverts(head, base, pushed) {
      try {
        return git('rev-parse', `${head}^`) === pushed && git('rev-parse', `${head}^{tree}`) === git('rev-parse', `${base}^{tree}`);
      } catch { return false; } // not a commit the factory made
    },
    push: (commit) => { git('push', '-q', url, `${commit}:${ref}`); },
    deploy(commit) {
      const [latest] = JSON.parse(run(gh,
        ['run', 'list', '--repo', repo, '--workflow', workflow, '--commit', commit, '--json', 'databaseId,status,conclusion'], undefined, env()));
      if (!latest || latest.status !== 'completed') return 'pending';
      if (latest.conclusion === 'failure') return 'failure';
      if (latest.conclusion !== 'success') return 'unknown';
      // A workflow whose jobs were skipped deployed nothing: the deploy job itself must have run.
      const { jobs } = JSON.parse(run(gh, ['run', 'view', String(latest.databaseId), '--repo', repo, '--json', 'jobs'], undefined, env()));
      return jobs.some((j: { name: string; conclusion: string }) => j.name === job && j.conclusion === 'success')
        ? 'success' : 'unknown';
    },
  };
}
