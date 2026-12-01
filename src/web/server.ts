// The page's server. It can start a push to production and containers on this PC may reach it,
// so every API request needs the token and the Host must be this machine's own.
import * as http from 'node:http';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { extname, join, normalize, sep } from 'node:path';
import { rows, sheet, shotPath } from '../application/sheet.ts';
import { runDir } from '../adapters/store.ts';

/** Starts a command on a run as its own process and calls exit when it ends. */
export type Start = (id: string, action: string, args: string[], exit: () => void) => void;
export interface Options { root: string; token: string; start: Start; dist: string }

const HEADERS = {
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; " +
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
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

function api(options: Options, res: http.ServerResponse, parts: string[]): void {
  const [runs, id, shots, viewport, name] = parts;
  if (runs !== 'runs') return send(res, 404, 'not found');
  if (id === undefined) return sendJson(res, 200, rows(options.root));
  if (shots === undefined) return sendJson(res, 200, sheet(options.root, id));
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

export function createServer(options: Options): http.Server {
  const server = http.createServer((req, res) => {
    const { port } = server.address() as { port: number };
    // A page on another site that resolves its own name to 127.0.0.1 arrives with that name.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? '')) return send(res, 403, 'forbidden');
    try {
      const raw = (req.url ?? '/').split('?')[0]!;
      if (!raw.startsWith('/api/')) return page(options.dist, res, decodeURIComponent(raw));
      if (!matches(req.headers['x-factory-token'], options.token)) return send(res, 401, 'the link has no valid key');
      api(options, res, raw.slice('/api/'.length).split('/').map(decodeURIComponent));
    } catch {
      send(res, 404, 'not found'); // a bad id, a link, a missing or unreadable file: say nothing more
    }
  });
  return server;
}
