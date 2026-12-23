// The page's server. It can start a push to production and containers on this PC may reach it,
// so every API request needs the token and the Host must be this machine's own.
import * as http from 'node:http';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { extname, join, normalize, sep } from 'node:path';
import { rows, sheet, shotPath } from '../application/sheet.ts';
import { recordView } from '../application/record-view.ts';
import { loadState, runDir } from '../adapters/store.ts';
import { readQuota } from '../adapters/quota-snapshot.ts';
import { repoOf, settingsFile } from '../adapters/home.ts';
import { forecastView } from '../application/forecast-view.ts';
import { USAGE_COMMAND } from '../adapters/tools.ts';
import { readUsage } from '../adapters/usage.ts';
import { costs } from '../domain/usage.ts';
import type { ForecastView, MachineView } from '../application/sheet-types.ts';
import { ACTIONS, decide, Refused } from './actions.ts';

/** Starts a command on a run as its own process and calls exit when it ends. */
export type Start = (id: string, action: string, args: string[], exit: () => void) => void;
/** Starts `factory new` for a run that has no id yet. */
export type Begin = (args: string[]) => void;
/** root: the data home. code: the checkout, which the page's own files and the repositories beside it belong to. */
export interface Options {
  root: string; code: string; token: string; start: Start; begin: Begin; dist: string;
  /** The names the page may be reached by (with the port). Default: this machine's own. Anything else is refused. */
  hosts?: string[];
  /** This machine's release and health, for the page's machine view. */
  machine?: () => Promise<MachineView>;
}

/** Projects the page may start a run for: a `projects/<name>.json` whose repository is where `repoOf` says. */
export const startable = (root: string, code: string) => {
  try {
    return readdirSync(join(root, 'projects')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
      .filter((name) => existsSync(join(repoOf(root, code, name), '.git'))).sort();
  } catch { return []; } // no projects folder yet
};

const HEADERS = {
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; " +
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

const send = (res: http.ServerResponse, status: number, body: string | Buffer, type = 'text/plain; charset=utf-8') => {
  res.writeHead(status, { ...HEADERS, 'content-type': type });
  res.end(body);
};
export const sendJson = (res: http.ServerResponse, status: number, value: unknown) =>
  send(res, status, JSON.stringify(value), 'application/json');

const matches = (given: unknown, token: string) =>
  typeof given === 'string' && Buffer.byteLength(given) === Buffer.byteLength(token) &&
  timingSafeEqual(Buffer.from(given), Buffer.from(token));

/** The quota check for a run waiting for approval, from the settings, the ledger and the kept readings. Null when any of them cannot be read. */
function forecastOf(options: Options, id: string): ForecastView | null {
  try {
    const state = loadState(runDir(options.root, id));
    const settings = JSON.parse(readFileSync(settingsFile(options.code, options.root), 'utf8'));
    return forecastView({ roles: settings.roles, costs: costs(readUsage(options.root)), quota: readQuota(options.root),
      reserve: settings.limits?.quotaReserve, free: (tool) => !USAGE_COMMAND[tool as keyof typeof USAGE_COMMAND] }, state.maxAgentRuns - state.agentRuns);
  } catch { return null; }
}

function api(options: Options, res: http.ServerResponse, parts: string[]): void {
  const [runs, id, shots, viewport, name] = parts;
  if (runs === 'projects' && parts.length === 1) return sendJson(res, 200, startable(options.root, options.code));
  if (runs === 'quota' && parts.length === 1) return sendJson(res, 200, readQuota(options.root));
  if (runs === 'record' && parts.length === 1) return sendJson(res, 200, recordView(options.root));
  if (runs !== 'runs') return send(res, 404, 'not found');
  if (id === undefined) return sendJson(res, 200, rows(options.root));
  if (shots === undefined) {
    const one = sheet(options.root, id);
    return sendJson(res, 200, one.need === 'approval' ? { ...one, forecast: forecastOf(options, id) } : one);
  }
  if (shots !== 'shots' || parts.length !== 5) return send(res, 404, 'not found');
  send(res, 200, readFileSync(shotPath(runDir(options.root, id), viewport!, name!)), 'image/png');
}

function page(dist: string, res: http.ServerResponse, path: string): void {
  const index = join(dist, 'index.html');
  if (!existsSync(index))
    return send(res, 503, 'The page is not built. Run: npm --prefix ui ci && npm --prefix ui run build');
  const wanted = join(dist, normalize(path));
  const inside = wanted.startsWith(dist + sep) && existsSync(wanted) && lstatSync(wanted).isFile();
  const file = inside ? wanted : index;
  send(res, 200, readFileSync(file), TYPES[extname(file)] ?? 'application/octet-stream');
}

const LIMIT = 64 * 1024;

async function body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= LIMIT) chunks.push(chunk); // read to the end so that the refusal can be delivered
  }
  if (size > LIMIT) throw new Refused(400, 'too long');
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Refused(400, 'not JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Refused(400, 'not an object');
  return value as Record<string, unknown>;
}

export function createServer(options: Options): http.Server {
  const starting = new Set<string>(); // started here and not yet ended: the run's own lock may not exist yet
  async function act(req: http.IncomingMessage, res: http.ServerResponse, parts: string[]): Promise<void> {
    const [runs, id, action] = parts;
    if (runs === 'new' && parts.length === 1) {
      const given = await body(req);
      const { project, goal } = given;
      if (typeof project !== 'string' || !startable(options.root, options.code).includes(project)) throw new Refused(400, 'choose a project');
      if (typeof goal !== 'string' || !goal.trim() || goal.includes('\0')) throw new Refused(400, 'write the goal first');
      try { options.begin(['new', '--project', project, '--', repoOf(options.root, options.code, project), goal.trim()]); } catch {
        throw new Refused(500, 'the command could not be started');
      }
      return sendJson(res, 202, { started: true });
    }
    if (runs !== 'runs' || parts.length !== 3 || !Object.hasOwn(ACTIONS, action!)) return send(res, 404, 'not found');
    const given = await body(req);
    // No await from here to the start: two clicks cannot both pass.
    // A stop is the one action that does not wait for the run's running command.
    const key = action === 'stop' ? `${id} stop` : id!;
    if (starting.has(key) || starting.has(`${id} stop`)) throw new Refused(409, 'an action on this run is already starting');
    const argv = decide(options.root, id!, action!, given);
    if (argv) {
      starting.add(key);
      try { options.start(id!, action!, argv, () => starting.delete(key)); } catch {
        starting.delete(key); // nothing runs, so nothing will ever say it ended
        throw new Refused(500, 'the command could not be started');
      }
    }
    sendJson(res, 202, { started: true });
  }
  const server = http.createServer(async (req, res) => {
    const { port } = server.address() as { port: number };
    // A page on another site that resolves its own name to this address arrives with that name.
    if (!(options.hosts ?? ['127.0.0.1', 'localhost']).map((h) => `${h}:${port}`).includes(req.headers.host ?? '')) return send(res, 403, 'forbidden');
    try {
      const raw = (req.url ?? '/').split('?')[0]!;
      if (!raw.startsWith('/api/')) return page(options.dist, res, decodeURIComponent(raw));
      if (!matches(req.headers['x-factory-token'], options.token)) return send(res, 401, 'the link has no valid key');
      const parts = raw.slice('/api/'.length).split('/').map(decodeURIComponent);
      if (req.method === 'GET' && parts.length === 1 && parts[0] === 'machine' && options.machine) return sendJson(res, 200, await options.machine());
      if (req.method === 'POST') await act(req, res, parts);
      else api(options, res, parts);
    } catch (error) {
      if (error instanceof Refused) return sendJson(res, error.status, { reason: error.message });
      send(res, 404, 'not found'); // a bad id, a link, a missing or unreadable file: say nothing more
    }
  });
  return server;
}
