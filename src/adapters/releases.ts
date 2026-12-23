// The releases installed under <home>/releases/<version>, the `current` link to one of them, and the `factory` on the PATH that follows it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { holder } from './lock.ts';
import type { Available } from '../application/upgrade.ts';

const VERSION = /^v\d+\.\d+\.\d+$/; // it becomes a folder name: nothing the network says is used as a path before it matches
const MAX_BYTES = 200_000_000;

export const releasesDir = (home: string) => join(home, 'releases');
export const dirOf = (home: string, version: string) => join(releasesDir(home), version);
export const installed = (home: string, version: string) => existsSync(join(dirOf(home, version), 'release.json'));

/** The release the `current` link points at. */
export function live(home: string): string | null {
  try { const name = basename(readlinkSync(join(home, 'current'))); return VERSION.test(name) ? name : null; } catch { return null; }
}

const GITHUB = { Accept: 'application/vnd.github+json', 'User-Agent': 'dark-factory' };

/** The latest published release of `repo` (owner/name): its parsed answer and its version. The public API, no credential, nothing about this machine. */
async function latestRelease(repo: string, get: typeof fetch) {
  if (!/^[A-Za-z0-9-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repo)) throw new Error(`not a repository: ${repo}`);
  const answer = await get(`https://api.github.com/repos/${repo}/releases/latest`, { headers: GITHUB });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status} for the latest release of ${repo}`);
  const release = await answer.json() as { tag_name?: string; assets?: { name: string; browser_download_url: string }[] };
  const version = release.tag_name ?? '';
  if (!VERSION.test(version)) throw new Error(`the latest release has no usable version: ${version}`);
  return { release, version };
}

/** Only the version of the latest release: for telling the owner an update exists. */
export async function latestVersion(repo: string, get: typeof fetch = fetch): Promise<string> {
  return (await latestRelease(repo, get)).version;
}

/** The latest release of `repo` and the sha256 it published. */
export async function available(repo: string, get: typeof fetch = fetch): Promise<Available> {
  const { release, version } = await latestRelease(repo, get);
  const headers = GITHUB;
  const urlOf = (name: string) => {
    const url = release.assets?.find((a) => a.name === name)?.browser_download_url;
    if (!url?.startsWith(`https://github.com/${repo}/releases/download/${version}/`)) throw new Error(`${version} has no ${name} published by ${repo}`);
    return url;
  };
  const tarball = urlOf(`dark-factory-${version}.tar.gz`);
  const published = await get(urlOf(`dark-factory-${version}.tar.gz.sha256`), { headers });
  const sha256 = (await published.text()).trim().split(/\s+/)[0] ?? '';
  if (!published.ok || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`${version}'s sha256 file does not say a sha256`);
  return { version, tarball, sha256 };
}

export async function download(url: string, get: typeof fetch = fetch): Promise<Uint8Array> {
  const answer = await get(url, { headers: { 'User-Agent': 'dark-factory' } });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status} for ${url}`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error('the download is far larger than a release');
  return bytes;
}

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Unpacks next to its place and renames, so a release is whole or absent. The tarball must be that version, by its own release.json. */
export function unpack(home: string, bytes: Uint8Array, version: string): void {
  if (!VERSION.test(version)) throw new Error(`not a version: ${version}`);
  mkdirSync(releasesDir(home), { recursive: true, mode: 0o700 });
  const stage = mkdtempSync(join(releasesDir(home), '.unpack-'));
  try {
    writeFileSync(join(stage, 'release.tar.gz'), bytes);
    execFileSync('tar', ['-xzf', join(stage, 'release.tar.gz'), '-C', stage, '--no-same-owner'], { stdio: 'pipe' });
    const folder = join(stage, `dark-factory-${version}`);
    const said = JSON.parse(readFileSync(join(folder, 'release.json'), 'utf8')).version;
    if (said !== version) throw new Error(`the tarball says it is ${said}, not ${version}`);
    if (existsSync(dirOf(home, version))) return; // another upgrade got there first
    renameSync(folder, dirOf(home, version));
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

export const discard = (home: string, version: string) => rmSync(dirOf(home, version), { recursive: true, force: true });

/** Switches `current` (a whole new link renamed over the old one) and makes sure `bin` follows it. */
export function link(home: string, version: string, bin = join(homedir(), '.local/bin/factory')): void {
  const tmp = join(home, `.current-${process.pid}`);
  rmSync(tmp, { force: true });
  symlinkSync(join('releases', version), tmp);
  renameSync(tmp, join(home, 'current'));
  const target = join(home, 'current/src/cli.js');
  let kind: string | null = null;
  try { kind = lstatSync(bin).isSymbolicLink() ? 'link' : 'file'; } catch { /* none yet */ }
  if (kind === 'file') throw new Error(`${bin} is a file, not a link: not replacing it`);
  if (kind === null || readlinkSync(bin) !== target) {
    mkdirSync(join(bin, '..'), { recursive: true });
    const aside = `${bin}.${process.pid}`;
    symlinkSync(target, aside);
    renameSync(aside, bin);
  }
}

/** Removes every installed release not in `keep` (and what an interrupted unpack left); says which. */
export function prune(home: string, keep: string[]): string[] {
  let names: string[] = [];
  try { names = readdirSync(releasesDir(home)); } catch { return []; }
  const gone: string[] = [];
  for (const name of names) {
    if (name.startsWith('.unpack-')) { rmSync(join(releasesDir(home), name), { recursive: true, force: true }); continue; }
    if (VERSION.test(name) && !keep.includes(name)) { discard(home, name); gone.push(name); }
  }
  return gone;
}

/** The `factory` the shell would run, when it is not the one `link` makes. */
export function shadow(home: string, path = process.env.PATH ?? ''): string | null {
  const mine = realpathSync(join(home, 'current/src/cli.js'));
  for (const dir of path.split(delimiter)) {
    const candidate = join(dir || '.', 'factory');
    try { accessSync(candidate, constants.X_OK); } catch { continue; }
    return realpathSync(candidate) === mine ? null : candidate;
  }
  return null;
}

/** The runs a live process is working on. */
export function busy(home: string): string[] {
  try { return readdirSync(join(home, 'runs')).filter((id) => holder(join(home, 'runs', id)) !== null); } catch { return []; }
}
