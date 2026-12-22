// Credentials for GitHub without a login or a personal token: a GitHub App installed on the repositories the factory
// may ship to. <home>/github-app.json says which app; its private key stays in a 0600 file. Each use asks GitHub for a
// token that lasts an hour and works on one repository only, with the two permissions shipping needs.
import { createSign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

export interface App { appId: string; installationId: string; keyFile: string }
/** The extra environment `gh` and `git` need to act on one repository (`owner/name`). */
export type Auth = (slug: string) => NodeJS.ProcessEnv;
/** One HTTPS request, synchronous because the git and gh calls it feeds are: a POST with a body, else a GET. Returns the response body. */
export type Post = (url: string, headers: string[], body?: string) => string;

const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');

/** The app's settings, or null when the home has none (then the user's own gh login is used). */
export function readApp(home: string, user = homedir()): App | null {
  const file = join(home, 'github-app.json');
  if (!existsSync(file)) return null;
  const { appId, installationId, keyFile } = JSON.parse(readFileSync(file, 'utf8'));
  if (![appId, installationId, keyFile].every((v) => typeof v === 'string' && v)) throw new Error(`${file} needs appId, installationId and keyFile`);
  const key = keyFile.startsWith('~/') ? join(user, keyFile.slice(2)) : resolve(home, keyFile);
  if (!existsSync(key)) throw new Error(`${key} (the app's private key) does not exist`);
  if (statSync(key).mode & 0o077) throw new Error(`${key} can be read by others: run chmod 600 on it`);
  return { appId, installationId, keyFile: key };
}

/** The signed proof that we are the app; GitHub accepts it for ten minutes at most. */
export function appJwt(app: App, now: number): string {
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64(JSON.stringify({ iat: now - 60, exp: now + 540, iss: app.appId })); // iat back 60s for clock drift
  const signature = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(readFileSync(app.keyFile));
  return `${head}.${claims}.${b64(signature)}`;
}

/** curl reads the request from stdin, so neither the signed proof nor the token shows in the process list. */
export const curlPost: Post = (url, headers, body) => {
  try {
    return execFileSync('curl', ['-sS', '--fail-with-body', '--max-time', '30', '-K', '-'], {
      encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
      input: [`url = "${url}"`, ...headers.map((h) => `header = "${h}"`), ...(body === undefined ? [] : [`data = "${body.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`])].join('\n'),
    });
  } catch (error) { // curl's own words and GitHub's reply (never the command line, which holds nothing secret anyway)
    const { stderr, stdout, message } = error as { stderr?: string; stdout?: string; message: string };
    throw new Error(`${stderr ?? ''} ${stdout ?? ''}`.replace(/\s+/g, ' ').trim().slice(0, 300) || message);
  }
};

/** A token for one repository, cached until five minutes before it expires. */
export function appAuth(app: App, post: Post = curlPost, clock: () => number = () => Date.now()): Auth {
  const cache = new Map<string, { token: string; until: number }>();
  return (slug) => {
    const [owner, name] = slug.split('/');
    if (!owner || !name) throw new Error(`not a repository: ${slug}`);
    let hit = cache.get(slug);
    if (!hit || hit.until < clock()) {
      let reply: string;
      try {
        reply = post(`https://api.github.com/app/installations/${app.installationId}/access_tokens`, [
          `Authorization: Bearer ${appJwt(app, Math.floor(clock() / 1000))}`, 'Accept: application/vnd.github+json', 'X-GitHub-Api-Version: 2022-11-28'],
        JSON.stringify({ repositories: [name], permissions: { contents: 'write', actions: 'read' } }));
      } catch (error) { throw new Error(`GitHub would not give the app a token for ${slug} (is the app installed on it, with contents and actions?): ${(error as Error).message}`); }
      const { token, expires_at } = JSON.parse(reply);
      if (typeof token !== 'string' || !token || !(Date.parse(expires_at) > 0)) throw new Error(`GitHub's reply for ${slug} holds no usable token`);
      hit = { token, until: Date.parse(expires_at) - 5 * 60_000 };
      cache.set(slug, hit);
    }
    const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${hit.token}`).toString('base64')}`;
    // git reads this config from the environment, so the token is in no argument and in no file.
    return { GH_TOKEN: hit.token, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: header };
  };
}

/** The `owner/name` of every repository the app is installed on (the first hundred): the owner's own answer, given in GitHub's settings. */
export function installedRepos(app: App, post: Post = curlPost, clock: () => number = () => Date.now()): string[] {
  const headers = (auth: string) => [`Authorization: ${auth}`, 'Accept: application/vnd.github+json', 'X-GitHub-Api-Version: 2022-11-28'];
  const { token } = JSON.parse(post(`https://api.github.com/app/installations/${app.installationId}/access_tokens`,
    headers(`Bearer ${appJwt(app, Math.floor(clock() / 1000))}`), JSON.stringify({ permissions: { metadata: 'read' } })));
  if (typeof token !== 'string' || !token) throw new Error('GitHub gave no token to list the installation');
  const { repositories } = JSON.parse(post('https://api.github.com/installation/repositories?per_page=100', headers(`Bearer ${token}`)));
  if (!Array.isArray(repositories)) throw new Error('GitHub gave no list of repositories');
  return repositories.map((r: { full_name: string }) => r.full_name);
}
