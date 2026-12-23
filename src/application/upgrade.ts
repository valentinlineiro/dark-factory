// `factory upgrade`: take the latest release the repository published, check it, and switch to it. Nothing else deploys the factory.
// The order keeps the running version usable at every step: nothing is switched until the new one has passed its own checks.

/** A release as the repository publishes it: the tarball and the sha256 published beside it. */
export interface Available { version: string; tarball: string; sha256: string }

export interface UpgradeDeps {
  /** The release the `current` link points at; null before the first install. */
  live: () => string | null;
  available: () => Promise<Available>;
  installed: (version: string) => boolean;
  dir: (version: string) => string;
  /** Runs that a process is working on now. */
  busy: () => string[];
  download: (url: string) => Promise<Uint8Array>;
  sha256: (bytes: Uint8Array) => string;
  /** Unpacks into releases/<version>; throws when the tarball is not that release. */
  unpack: (bytes: Uint8Array, version: string) => void;
  discard: (version: string) => void;
  /** The release's own `init --login` and `doctor`, as they would run after the switch; true when both pass. */
  prepare: (dir: string) => boolean;
  /** `init` of the version that is running, to put back the image and the record the new release's `init` replaced. */
  restore: () => void;
  link: (version: string) => void;
  /** Releases other than these two are removed. */
  prune: (keep: string[]) => string[];
  /** Another `factory` earlier on the PATH than the one this installs, if there is one. */
  shadow: () => string | null;
  say: (message: string) => void;
}

export async function upgrade(deps: UpgradeDeps): Promise<{ ok: boolean }> {
  const now = deps.live(), next = await deps.available();
  if (now === next.version) { deps.say(`Already on ${now}, the latest.`); return { ok: true }; }
  const busy = deps.busy();
  if (busy.length) { deps.say(`! ${busy.length === 1 ? `run ${busy[0]} is` : `runs ${busy.join(', ')} are`} being worked on: let it finish, or stop it, and run this again`); return { ok: false }; }
  const fresh = !deps.installed(next.version);
  if (fresh) {
    deps.say(`Downloading ${next.version}…`);
    const bytes = await deps.download(next.tarball);
    if (deps.sha256(bytes) !== next.sha256) { deps.say(`! what was downloaded is not what ${next.version} published (sha256 differs): nothing was installed`); return { ok: false }; }
    deps.unpack(bytes, next.version);
  }
  if (!deps.prepare(deps.dir(next.version))) {
    deps.say(`! ${next.version} did not pass its own checks (above): ${now ? `staying on ${now}` : 'nothing was switched'}`);
    if (now) deps.restore();
    if (fresh) deps.discard(next.version);
    return { ok: false };
  }
  deps.link(next.version);
  deps.say(`Now on ${next.version}${now ? ` (was ${now})` : ''}.`);
  for (const gone of deps.prune([next.version, ...(now ? [now] : [])])) deps.say(`Removed ${gone}.`);
  const other = deps.shadow();
  if (other) deps.say(`! \`factory\` on your PATH is ${other}, not this one: remove it, or this keeps running the old version`);
  return { ok: true };
}
