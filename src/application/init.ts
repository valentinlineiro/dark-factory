// First-time setup for someone who just cloned the factory: check the machine, make the data home with starter
// settings, build the image. Safe to run again: it never overwrites settings.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { layer, type LayerDeps } from './local-tools.ts';

export interface InitDeps {
  node: string;                          // process.versions.node
  docker: (args: string[]) => string;    // throws when the command fails
  git: () => boolean;
  hasImage: () => boolean;
  /** Builds dark-factory:latest. fromHost: copy the CLIs installed on this machine instead of installing them in the image. */
  build: (fromHost: boolean) => void;
  /** Version label of the local dark-factory:latest, if it has one (set on images a release built). */
  imageVersion: () => string | undefined;
  /** Pulls a release's image by digest and tags it dark-factory:latest. */
  pull: (ref: string) => void;
  /** Tools the owner added on top of a release image (<home>/tools), see local-tools.ts. */
  layers: Pick<LayerDeps, 'added' | 'labelled' | 'build' | 'record'>;
  say: (message: string) => void;
}
/** What a release says about itself (release.json): its version and the digest of the image it was built with. */
export interface Release { version: string; image: string; repo?: string }
export interface InitOptions { code: string; home: string; login?: boolean; rebuild?: boolean; release?: Release }

/**
 * The account-login template without `agy`. Antigravity has no public installer, so an image a release built does not have it:
 * keeping it in the settings would only make `doctor` fail on tools that can never run.
 */
export function withoutAgy(template: string): string {
  const settings = JSON.parse(template);
  for (const role of Object.keys(settings.roles)) settings.roles[role] = settings.roles[role].filter((pick: { tool: string }) => pick.tool !== 'agy');
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/** What is wrong with the machine, in words: empty when it can run the factory. */
export function problems(deps: Pick<InitDeps, 'node' | 'docker' | 'git'>): string[] {
  const found: string[] = [];
  if (Number(deps.node.split('.')[0]) < 24) found.push(`Node 24 or newer is needed, this is ${deps.node}`);
  try { deps.docker(['version', '--format', '{{.Server.Version}}']); }
  catch { found.push('Docker is not installed or not running (the factory runs every agent and every check in a container)'); }
  if (!deps.git()) found.push('git is not installed');
  return found;
}

export function init(deps: InitDeps, { code, home, login = false, rebuild = false, release }: InitOptions): { ok: boolean } {
  const wrong = problems(deps);
  if (wrong.length) {
    for (const w of wrong) deps.say(`! ${w}`);
    return { ok: false };
  }
  for (const d of ['projects', 'settings']) mkdirSync(join(home, d), { recursive: true, mode: 0o700 });
  const settings = join(home, 'settings/tools.json');
  if (existsSync(settings)) deps.say(`Kept your settings: ${settings}`);
  else {
    const template = join(code, 'settings', login ? 'tools.json' : 'tools.keys.json');
    const noAgy = login && release && !deps.layers.added().some((t) => t.name === 'agy'); // a release image has no agy unless the owner added it
    if (noAgy) writeFileSync(settings, withoutAgy(readFileSync(template, 'utf8')));
    else copyFileSync(template, settings);
    deps.say(`Wrote ${settings} (${login ? 'account logins' : 'API keys'}${noAgy ? ', without agy: add it with `factory tool add agy <binary>` and put it back in the roles' : ''})`);
  }
  if (release) {
    if (deps.imageVersion() === release.version && !rebuild) deps.say(`The image of release ${release.version} is already here (--rebuild to pull it again).`);
    else { deps.say(`Pulling the image of release ${release.version}…`); deps.pull(release.image); }
    layer({ ...deps.layers, pull: deps.pull, say: deps.say }, release.image);
  } else if (deps.hasImage() && !rebuild) deps.say('The image is already built (--rebuild to build it again).');
  else {
    deps.say(login ? 'Building the image with the agent CLIs installed on this machine…' : 'Building the image (installs the agent CLIs inside it)…');
    deps.build(login);
  }
  if (!release) deps.layers.record(); // a release's layer() records itself
  const factory = release ? 'factory' : 'src/cli.ts'; // an installed release has the command on the PATH
  deps.say(login
    ? `\nNext:\n  ${factory} login claude   (and ${release ? 'opencode' : 'agy, opencode'}, as your settings use them)\n  ${factory} doctor\n  ${factory} ui`
    : `\nNext:\n  export ANTHROPIC_API_KEY=…   and the key of the builder's provider (see README: API keys), or put them in ${join(home, 'keys.env')}\n  ${factory} doctor\n  add ${join(home, 'projects/<name>.json')} for each repository (see projects/piano-coach.json), then: ${factory} ui`);
  return { ok: true };
}
