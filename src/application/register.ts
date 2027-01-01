// Letting the factory work on a repository, and stopping. The owner's two steps are installing the GitHub App on it and
// running this: the repository can never register itself, because its contents are not trusted.
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

export interface RegisterDeps {
  root: string;
  /** Every `owner/name` the configured forge credentials can push to. */
  installed: () => string[];
  registered: () => string[];
  save: (list: string[]) => void;
  /** Where the repository is cloned, and the clone itself (a no-op when it is already there and current). */
  repoOf: (name: string) => string;
  clone: (repo: string, branch: string, url: string) => void;
  say: (message: string) => void;
  /** Base HTTPS URL of the forge (default `https://github.com`). */
  remoteBase?: string;
}
export interface RegisterOptions { name?: string; branch?: string; workflow?: string }

const SLUG = /^[\w.-]+\/[\w.-]+$/;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A flag given now wins; else what the project file already says; else the usual defaults. */
export function register(deps: RegisterDeps, slug: string, { name, branch, workflow }: RegisterOptions = {}): void {
  if (!SLUG.test(slug)) throw new Error(`not owner/name: ${slug}`);
  const installed = deps.installed().find((r) => same(r, slug));
  if (!installed) throw new Error(`the GitHub App is not installed on ${slug}: add it to the installation in GitHub's settings, then register again`);
  const project = name ?? installed.split('/')[1]!;
  if (!/^\w[\w.-]*$/.test(project)) throw new Error(`not a project name: ${project}`);
  const list = deps.registered();
  if (!list.some((r) => same(r, slug))) deps.save([...list, installed]);
  const file = join(deps.root, 'projects', `${project}.json`);
  const settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const fresh = !existsSync(file);
  const base = (deps.remoteBase ?? 'https://github.com').replace(/\/+$/, '');
  settings.repo ??= `~/code/${project}`;
  settings.ship = { ...settings.ship, branch: branch ?? settings.ship?.branch ?? 'main', workflow: workflow ?? settings.ship?.workflow ?? 'deploy.yml', url: `${base}/${installed}.git` };
  mkdirSync(join(deps.root, 'projects'), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  deps.clone(deps.repoOf(project), settings.ship.branch, settings.ship.url);
  deps.say(`Registered ${installed} as project "${project}".` +
    (fresh ? ` ${file} holds only repo and ship: add install, checks, serve, url, testFiles and configFiles before the first run.` : ''));
}

export function unregister(deps: Pick<RegisterDeps, 'registered' | 'save' | 'say'>, slug: string): void {
  const list = deps.registered();
  if (!list.some((r) => same(r, slug))) throw new Error(`${slug} is not registered`);
  deps.save(list.filter((r) => !same(r, slug)));
  deps.say(`Unregistered ${slug}: the factory neither clones from it nor ships to it any more. Its project file and clone stay; to also cut GitHub's side, remove it from the app's installation.`);
}
