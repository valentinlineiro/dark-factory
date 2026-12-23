// Runs one command in a throwaway container. No shell anywhere on the way.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

export interface Mount { host: string; path: string; readOnly: boolean }
export interface ContainerRequest {
  name: string; argv: string[]; mounts: Mount[]; workdir: string; timeoutMs: number; env?: Record<string, string>;
  detach?: boolean; network?: string; cpus?: number; ports?: string[];
  /** Memory cap such as '6g', swap included: a runaway build is killed, not the machine. */
  memory?: string;
  /** Names of host environment variables to pass in (a key): only the name goes on the command line, never the value. */
  secretEnv?: string[];
}
export interface ContainerResult { code: number; stdout: string; stderr: string; ms: number; timedOut: boolean }
export type RunContainer = (req: ContainerRequest) => Promise<ContainerResult>;

const IMAGE = 'dark-factory:latest';
const MAX_OUTPUT = 10_000_000; // ponytail: keeps the tail only; stream to a file if a report ever needs more

export function dockerArgs(req: ContainerRequest): string[] {
  return [
    'run', '--rm', '--init', ...(req.detach ? ['-d'] : []), ...(req.network ? ['--network', req.network] : []), ...(req.ports ?? []).flatMap((p) => ['-p', p]), '--name', req.name,
    ...(req.cpus ? [`--cpuset-cpus=0-${req.cpus - 1}`] : []), // what a runner sees, so its workers match
    ...(req.memory ? ['--memory', req.memory, '--memory-swap', req.memory] : []),
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=2048',
    ...req.mounts.flatMap((m) => ['-v', `${m.host}:${m.path}${m.readOnly ? ':ro' : ''}`]),
    ...Object.entries(req.env ?? {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ...(req.secretEnv ?? []).flatMap((name) => ['-e', name]),
    '-w', req.workdir, IMAGE, ...req.argv,
  ];
}

/** The names a run's containers go by, one per kind of step. */
/** Containers that hold an agent login run on an internal network whose only way out is the allowlist proxy. */
export const AGENT_NETWORK = 'df-agents';
const PROXY = 'df-egress';
const proxyUrl = `http://${PROXY}:3128`;
export const AGENT_ENV: Record<string, string> = {
  HTTPS_PROXY: proxyUrl, https_proxy: proxyUrl, HTTP_PROXY: proxyUrl, http_proxy: proxyUrl, NODE_USE_ENV_PROXY: '1',
};

function needImage(): void {
  try { execFileSync('docker', ['image', 'inspect', IMAGE], { stdio: 'ignore' }); }
  catch { throw new Error(`the agent image ${IMAGE} is not here: run factory init`); } // else docker would try to pull it from a public registry
}

/** Whether the agent image has this program on its PATH. */
export function imageHas(program: string): boolean {
  needImage();
  try { execFileSync('docker', ['run', '--rm', '--entrypoint', 'sh', IMAGE, '-c', 'command -v "$0"', program], { stdio: 'ignore' }); return true; }
  catch { return false; }
}

/** Which of these programs the agent image has: one container for all of them. */
export function imageTools(programs: string[]): string[] {
  needImage();
  const out = execFileSync('docker', ['run', '--rm', '--network', 'none', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--entrypoint', 'sh', IMAGE, '-c', 'for p in "$@"; do command -v "$p" >/dev/null && echo "$p"; done', 'sh', ...programs], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return out.split('\n').filter(Boolean);
}

/** Runs a command in the agent image on the user's own terminal, with `home` as the tool's home. Only for signing in: the network is Docker's default. */
export function runInteractive(home: string, argv: string[]): number {
  needImage();
  const result = spawnSync('docker', ['run', '-it', '--rm', '--cap-drop=ALL', '--security-opt=no-new-privileges', '-v', `${resolve(home)}:/home/agent`, IMAGE, ...argv], { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Makes the internal network and the proxy that is its only exit; recreates the proxy when the list, the release or its state changed. */
export function ensureEgress(imageDir: string, allow: string[]): void {
  const list = allow.join(','), dir = resolve(imageDir);
  try { docker('network', 'inspect', AGENT_NETWORK); } catch { docker('network', 'create', '--internal', AGENT_NETWORK); }
  let label = '';
  // The proxy runs the proxy file of the release it was made for, and restarts with the machine: it must follow the release (an upgrade deletes the old one) and be running, not looping on a missing file.
  try { label = docker('inspect', '-f', '{{index .Config.Labels "df.allow"}} {{.State.Status}} {{index .Config.Labels "df.dir"}}', PROXY); } catch { /* none yet */ }
  if (label !== `${list} running ${dir}`) {
    removeContainer(PROXY);
    docker('run', '-d', '--name', PROXY, '--restart', 'unless-stopped', '--network', 'bridge', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--read-only', '--label', `df.allow=${list}`, '--label', `df.dir=${dir}`, '-e', `EGRESS_ALLOW=${list}`,
      '-v', `${dir}:/factory:ro`, IMAGE, 'node', '/factory/egress-proxy.mjs'); // absolute: a relative path is a volume name to docker
  }
  joinAgents();
}

/** Docker can refuse a connect for a moment after a container starts, so it is tried again; and an earlier miss is mended. */
function joinAgents(): void {
  for (let attempt = 1; ; attempt++) {
    try {
      if (!docker('inspect', '-f', '{{json .NetworkSettings.Networks}}', PROXY).includes(`"${AGENT_NETWORK}"`))
        docker('network', 'connect', AGENT_NETWORK, PROXY);
      return;
    } catch (error) {
      if (attempt >= 8) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

export const roleContainers = (id: string): string[] =>
  ['definer', 'builder', 'judge', 'attacker', 'head', 'verify', 'app', 'e2e'].map((step) => `df-${id}-${step}`);

export const removeContainer = (name: string) => {
  try { execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' }); } catch { /* none there */ }
};

/** Ends whatever containers still have this folder mounted. */
export const removeContainersUsing = (folder: string) => {
  try {
    const ids = execFileSync('docker', ['ps', '-aq', '--filter', `volume=${folder}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    for (const id of ids.split('\n').filter(Boolean)) removeContainer(id);
  } catch { /* no docker, so no container */ }
};

/** Output with the value of each named key replaced: a provider's error message may quote the key it refused. */
export function redact(text: string, names: string[] = [], env: NodeJS.ProcessEnv = process.env): string {
  return names.reduce((out, name) => {
    const value = env[name];
    return value && value.length >= 8 ? out.split(value).join(`[${name}]`) : out;
  }, text);
}

export const runContainer: RunContainer = (req) => {
  removeContainer(req.name); // left over from a killed factory
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn('docker', dockerArgs(req), { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    child.stdout.on('data', (d) => { stdout = (stdout + d).slice(-MAX_OUTPUT); });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-MAX_OUTPUT); });
    const timer = setTimeout(() => { timedOut = true; removeContainer(req.name); }, req.timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout: redact(stdout, req.secretEnv), stderr: redact(stderr, req.secretEnv), ms: Date.now() - started, timedOut });
    });
  });
};
