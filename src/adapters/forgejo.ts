// Shipping and repository registration against a self-hosted Forgejo instance.
// Mirrors github-app.ts + github.ts security boundaries: <home>/forgejo.json points to a 0600 token file,
// tokens travel only through curl stdin (-K -) or git GIT_CONFIG_* environment variables (never argv or .git/config),
// and publishing is strictly gated by the host allowlist (`factory register`).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { repoSlug, shipRefusal } from '../domain/ship.ts';
import { curlPost, type Auth, type Post } from './github-app.ts';
import type { Deploy, Remote } from './github.ts';

export interface Forgejo {
  /** Base HTTPS URL without trailing slash (e.g. `https://valentin.asymptote-decibel.ts.net`). */
  url: string;
  /** Exact hostname from `url`, used to anchor remote URL matching. */
  host: string;
  /** Forgejo username used for HTTPS git basic authentication. */
  user: string;
  /** Absolute path to the 0600 file holding the Forgejo access token. */
  tokenFile: string;
}

const run = (file: string, args: string[], cwd?: string, extra: NodeJS.ProcessEnv = {}) => execFileSync(file, args,
  { cwd, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extra } }).trim();

const readToken = (tokenFile: string): string => {
  if (!existsSync(tokenFile)) throw new Error(`${tokenFile} (the Forgejo token) does not exist`);
  if (statSync(tokenFile).mode & 0o077) throw new Error(`${tokenFile} can be read by others: run chmod 600 on it`);
  const token = readFileSync(tokenFile, 'utf8').trim();
  if (!token) throw new Error(`${tokenFile} is empty`);
  return token;
};

/** The Forgejo settings from `<home>/forgejo.json`, or null when the home has none. */
export function readForgejo(home: string, userHome = homedir()): Forgejo | null {
  const file = join(home, 'forgejo.json');
  if (!existsSync(file)) return null;
  const { url, user, tokenFile } = JSON.parse(readFileSync(file, 'utf8'));
  if (![url, user, tokenFile].every((v) => typeof v === 'string' && v.trim() !== ''))
    throw new Error(`${file} needs url, user and tokenFile`);
  const normalized = (url as string).trim().replace(/\/+$/, '');
  if (!normalized.startsWith('https://')) throw new Error(`${file}: url must start with https:// (got ${normalized})`);
  const parsed = new URL(normalized);
  if (!parsed.hostname) throw new Error(`${file}: invalid url ${normalized}`);
  const tokenPath = (tokenFile as string).startsWith('~/') ? join(userHome, (tokenFile as string).slice(2)) : resolve(home, tokenFile as string);
  readToken(tokenPath);
  return { url: normalized, host: parsed.hostname, user: (user as string).trim(), tokenFile: tokenPath };
}

/** Git HTTPS credentials for the configured Forgejo host, passed strictly via environment variables. */
export function forgejoAuth(cfg: Forgejo): Auth {
  return (slug) => {
    const [owner, name] = slug.split('/');
    if (!owner || !name) throw new Error(`not a repository: ${slug}`);
    const token = readToken(cfg.tokenFile);
    const header = `AUTHORIZATION: basic ${Buffer.from(`${cfg.user}:${token}`).toString('base64')}`;
    return {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `http.${cfg.url}/.extraheader`,
      GIT_CONFIG_VALUE_0: header,
    };
  };
}

/** Every non-mirror `owner/name` repository on Forgejo that the configured token can push to. */
export function forgejoRepos(cfg: Forgejo, post: Post = curlPost): string[] {
  const token = readToken(cfg.tokenFile);
  const raw = post(`${cfg.url}/api/v1/user/repos?limit=100`, [`Authorization: token ${token}`, 'Accept: application/json']);
  const repos = JSON.parse(raw);
  if (!Array.isArray(repos)) throw new Error('Forgejo gave no list of repositories');
  return repos
    .filter((r: { full_name?: unknown; mirror?: unknown; permissions?: { push?: unknown } }) =>
      typeof r.full_name === 'string' && r.permissions?.push === true && r.mirror !== true)
    .map((r: { full_name: string }) => r.full_name);
}

interface ActionTask {
  name?: string;
  head_sha?: string;
  status?: string;
  workflow_id?: string;
}

const PENDING_STATUSES = new Set(['waiting', 'running', 'queued', 'blocked']);

/** Forgejo implementation of `Remote`: identical git publish/revert semantics + Forgejo Actions polling. */
export function forgejoRemote(
  hostGit: string,
  url: string,
  branch: string,
  workflow: string,
  cfg: Forgejo,
  job = 'deploy',
  refuse: (url: string) => string | null = (u) => shipRefusal(u, [], [cfg.host]),
  post: Post = curlPost,
): Remote {
  const auth = forgejoAuth(cfg);
  const slug = repoSlug(url, [cfg.host]);
  const env = () => (slug ? auth(slug) : {});
  const git = (...args: string[]) => run('git', args, hostGit, env());
  const ref = `refs/heads/${branch}`;
  const commitTree = (of: string, parent: string, message: string) =>
    git('-c', 'user.name=dark-factory', '-c', 'user.email=factory@localhost',
      'commit-tree', `${of}^{tree}`, '-p', parent, '-m', message);

  return {
    head: () => git('ls-remote', url, ref).split('\t')[0],
    squash(base, candidate, message) {
      const refusal = refuse(url);
      if (refusal) throw new Error(refusal);
      return commitTree(candidate, base, message);
    },
    revert: (base, pushed, message) => commitTree(base, pushed, message),
    reverts(head, base, pushed) {
      try {
        return git('rev-parse', `${head}^`) === pushed && git('rev-parse', `${head}^{tree}`) === git('rev-parse', `${base}^{tree}`);
      } catch { return false; }
    },
    push: (commit) => { git('push', '-q', url, `${commit}:${ref}`); },
    deploy(commit): Deploy {
      if (!slug) throw new Error(`cannot poll Forgejo Actions for non-Forgejo remote: ${url}`);
      const token = readToken(cfg.tokenFile);
      const raw = post(`${cfg.url}/api/v1/repos/${slug}/actions/tasks`, [`Authorization: token ${token}`, 'Accept: application/json']);
      const parsed = JSON.parse(raw) as { workflow_runs?: ActionTask[] };
      const tasks = (parsed.workflow_runs ?? []).filter((t) => t.head_sha === commit && t.workflow_id === workflow);
      if (!tasks.length) return 'pending';
      if (tasks.some((t) => PENDING_STATUSES.has((t.status ?? '').toLowerCase()))) return 'pending';
      if (tasks.some((t) => (t.status ?? '').toLowerCase() === 'failure')) return 'failure';
      // Like GitHub: a workflow whose deploy job was skipped deployed nothing; the deploy job itself must succeed.
      return tasks.some((t) => t.name === job && (t.status ?? '').toLowerCase() === 'success')
        ? 'success' : 'unknown';
    },
  };
}
