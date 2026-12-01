import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { request, type Server } from 'node:http';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createServer, type Start } from '../src/web/server.ts';
import { fakeRun, root, write } from './support/runs.ts';

const TOKEN = 'secret-token';
const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

async function serve(built = true) {
  const base = root();
  const dir = fakeRun(base, 'r1');
  const dist = join(base, 'dist');
  if (built) { write(dist, 'index.html', '<app></app>'); write(dist, 'main.js', 'js'); }
  write(base, 'private.txt', 'private');
  const started: [string, string, string[]][] = [];
  const done: (() => void)[] = [];
  const start: Start = (id, action, args, exit) => { started.push([id, action, args]); done.push(exit); };
  const server = createServer({ root: base, token: TOKEN, start, dist });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  const get = (path: string, token: string | null = TOKEN, headers: Record<string, string> = {}) =>
    fetch(url + path, { headers: { ...(token === null ? {} : { 'x-factory-token': token }), ...headers } });
  /** Sends the path and Host exactly as given: fetch would tidy both. */
  const raw = (path: string, host = `127.0.0.1:${port}`) => new Promise<{ status: number; body: string }>((resolve) => {
    request({ host: '127.0.0.1', port, path, headers: { host, 'x-factory-token': TOKEN } }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode!, body }));
    }).end();
  });
  return { base, dir, url, port, get, raw, started, done };
}

test('shouldServeTheRunsAndASheetWhenTheTokenIsRight', async () => {
  const s = await serve();
  const rows = await (await s.get('/api/runs')).json();
  assert.deepEqual(rows.map((r: { id: string }) => r.id), ['r1']);
  assert.equal((await (await s.get('/api/runs/r1')).json()).done, 'it works');
  assert.equal((await s.get('/api/runs/nope')).status, 404);
});

test('shouldRefuseWith401WhenTheTokenIsMissingOrWrong', async () => {
  const s = await serve();
  for (const token of [null, '', 'wrong', `${TOKEN}x`])
    for (const path of ['/api/runs', '/api/runs/r1', '/api/runs/r1/shots/ipad/a.png'])
      assert.equal((await s.get(path, token)).status, 401, `${token} ${path}`);
});

test('shouldRefuseWith403WhenTheHostIsNotTheLocalAddress', async () => {
  const s = await serve();
  for (const host of ['evil.example', `host.docker.internal:${s.port}`, `127.0.0.1.evil.example:${s.port}`])
    for (const path of ['/api/runs', '/']) assert.equal((await s.raw(path, host)).status, 403, `${host} ${path}`);
  assert.equal((await s.raw('/api/runs', `localhost:${s.port}`)).status, 200);
});

test('shouldSendNosniffAndAContentSecurityPolicyOnEveryResponse', async () => {
  const s = await serve();
  for (const response of [await s.get('/'), await s.get('/api/runs'), await s.get('/api/runs', null), await s.get('/api/nothing')]) {
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-security-policy')!, /default-src 'self'.*frame-ancestors 'none'/);
  }
});

test('shouldSendNoCrossOriginHeadersWhenAnOriginAsks', async () => {
  const s = await serve();
  const response = await s.get('/api/runs', TOKEN, { origin: 'http://evil.example' });
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});

test('shouldServeARegularScreenshotAndRefuseALinkOrOtherFile', async () => {
  const s = await serve();
  const shots = join(s.dir, 'out/verify/results/shots/ipad');
  write(shots, 'a.png', 'png');
  write(shots, 'notes.txt', 'text');
  symlinkSync(join(s.base, 'private.txt'), join(shots, 'link.png'));
  const ok = await s.get('/api/runs/r1/shots/ipad/a.png');
  assert.deepEqual([ok.status, ok.headers.get('content-type'), await ok.text()], [200, 'image/png', 'png']);
  for (const path of ['ipad/link.png', 'ipad/notes.txt', 'ipad/..%2F..%2Fa.png', 'tv/a.png', 'ipad/%'])
    assert.equal((await s.raw(`/api/runs/r1/shots/${path}`)).status, 404, path);
});

test('shouldRefuseABadRunIdWhenItHoldsAPath', async () => {
  const s = await serve();
  for (const id of ['..', '%2e%2e', '..%2F..', '.hidden'])
    assert.equal((await s.raw(`/api/runs/${id}`)).status, 404, id);
});

test('shouldServeNothingOutsideDistWhenThePathClimbs', async () => {
  const s = await serve();
  assert.equal(await (await s.get('/main.js', null)).text(), 'js');
  for (const path of ['/../private.txt', '/%2e%2e/private.txt', '/..%2Fprivate.txt', '/some/route']) {
    const response = await s.raw(path);
    assert.ok(!response.body.includes('private'), path);
  }
  assert.equal(await (await s.get('/some/route', null)).text(), '<app></app>');
});

test('shouldSayHowToBuildThePageWhenItIsNotBuilt', async () => {
  const s = await serve(false);
  const response = await s.get('/', null);
  assert.equal(response.status, 503);
  assert.match(await response.text(), /npm --prefix ui ci && npm --prefix ui run build/);
});
