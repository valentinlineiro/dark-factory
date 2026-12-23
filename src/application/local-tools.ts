// Tools the release image cannot carry because they have no public installer (agy): the owner adds the binary, and it is
// layered on top of the pinned release image. Kept in <home>/tools, so a new release gets it again.
import { createHash } from 'node:crypto';

export interface Added { name: string; digest: string }
export interface LayerDeps {
  added: () => Added[];
  /** The `df.tools` label of dark-factory:latest: what is layered on it now, '' for the plain release. */
  labelled: () => string;
  /** Builds dark-factory:latest from the release image (by digest) plus these tools, labelled with `tag`. */
  build: (base: string, names: string[], tag: string) => void;
  /** Pulls the release image and tags it dark-factory:latest (the plain release). */
  pull: (ref: string) => void;
  /** Says what the image holds now (records/image.json). */
  record: () => void;
  say: (message: string) => void;
}
export interface ToolDeps extends LayerDeps {
  /** The tools that may be added. */
  allowed: string[];
  isExecutable: (file: string) => boolean;
  store: (name: string, file: string) => void;
  drop: (name: string) => boolean;
}

/** What identifies the layered set: changes when a tool is added, removed or replaced by a different binary. */
export const tagOf = (added: Added[]): string =>
  added.length ? createHash('sha256').update(added.map((a) => `${a.name}:${a.digest}`).sort().join('\n')).digest('hex').slice(0, 16) : '';

/** Makes dark-factory:latest the release image plus exactly the tools in <home>/tools; does nothing when it already is. */
export function layer(deps: LayerDeps, base: string): void {
  relayer(deps, base);
  deps.record(); // the image is final here, changed or not
}

function relayer(deps: LayerDeps, base: string): void {
  const added = deps.added(), want = tagOf(added);
  if (want === deps.labelled()) return;
  if (!added.length) { deps.say('No added tools: back to the plain release image…'); deps.pull(base); return; }
  const names = added.map((a) => a.name).sort();
  deps.say(`Adding ${names.join(', ')} to the image…`);
  deps.build(base, names, want);
}

function known(deps: ToolDeps, name: string): void {
  if (!deps.allowed.includes(name)) throw new Error(`no such tool to add: ${name} (${deps.allowed.join(', ')})`);
}

export function addTool(deps: ToolDeps, base: string | undefined, name: string, file: string): void {
  known(deps, name);
  if (!base) throw new Error('adding a tool is for a release install: a checkout builds its image from this machine\'s CLIs (scripts/build-image.sh)');
  if (!deps.isExecutable(file)) throw new Error(`${file} is not an x86-64 Linux executable (ELF)`);
  deps.store(name, file);
  layer(deps, base);
  deps.say(`${name} is in the image. Next: factory login ${name}`);
}

export function removeTool(deps: ToolDeps, base: string | undefined, name: string): void {
  known(deps, name);
  if (!deps.drop(name)) throw new Error(`${name} was not added`);
  if (base) layer(deps, base);
  deps.say(`${name} removed. Its login, if any, stays in logins/${name}: delete it and revoke it at the provider.`);
}
