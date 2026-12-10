// Runs one command in a throwaway container. No shell anywhere on the way.
import { spawn, execFileSync } from 'node:child_process';

export interface Mount { host: string; path: string; readOnly: boolean }
export interface ContainerRequest {
  name: string; argv: string[]; mounts: Mount[]; workdir: string; timeoutMs: number; env?: Record<string, string>;
  detach?: boolean; network?: string; cpus?: number; ports?: string[];
  /** Memory cap such as '6g', swap included: a runaway build is killed, not the machine. */
  memory?: string;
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

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Makes the internal network and the proxy that is its only exit; recreates the proxy when the list changed. */
export function ensureEgress(imageDir: string, allow: string[]): void {
  const list = allow.join(',');
  try { docker('network', 'inspect', AGENT_NETWORK); } catch { docker('network', 'create', '--internal', AGENT_NETWORK); }
  let label = '';
  try { label = docker('inspect', '-f', '{{index .Config.Labels "df.allow"}} {{.State.Running}}', PROXY); } catch { /* none yet */ }
  if (label === `${list} true`) return;
  removeContainer(PROXY);
  docker('run', '-d', '--name', PROXY, '--restart', 'unless-stopped', '--network', 'bridge', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--read-only', '--label', `df.allow=${list}`, '-e', `EGRESS_ALLOW=${list}`,
    '-v', `${imageDir}:/factory:ro`, IMAGE, 'node', '/factory/egress-proxy.mjs');
  docker('network', 'connect', AGENT_NETWORK, PROXY);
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
      resolve({ code: code ?? 1, stdout, stderr, ms: Date.now() - started, timedOut });
    });
  });
};
