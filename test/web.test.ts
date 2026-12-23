import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { OPTIONS } from '../src/cli-options.ts';
import { takeLock } from '../src/adapters/lock.ts';
import type { Escalation } from '../src/domain/run.ts';
import { request, type Server } from 'node:http';
import { dirname, join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { saveQuota } from '../src/adapters/quota-snapshot.ts';
import { createServer, type Start } from '../src/web/server.ts';
import type { MachineView } from '../src/application/sheet-types.ts';
import { starter } from '../src/web/start.ts';
import { fakeRun, root, write } from './support/runs.ts';

const TOKEN = 'secret-token';
const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

async function serve(built = true, hosts?: string[], machine?: () => Promise<MachineView>) {
  const base = root();
  const dir = fakeRun(base, 'r1');
  const dist = join(base, 'dist');
  if (built) { write(dist, 'index.html', '<app></app>'); write(dist, 'main.js', 'js'); }
  write(base, 'private.txt', 'private');
  const started: [string, string, string[]][] = [];
  const done: (() => void)[] = [];
  const start: Start = (id, action, args, exit) => { started.push([id, action, args]); done.push(exit); };
  const begun: string[][] = [];
  const server = createServer({ root: base, code: base, token: TOKEN, start, begin: (args) => { begun.push(args); }, dist, hosts, machine });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  const get = (path: string, token: string | null = TOKEN, headers: Record<string, string> = {}) =>
    fetch(url + path, { headers: { ...(token === null ? {} : { 'x-factory-token': token }), ...headers } });
  /** Sends the path and Host exactly as given: fetch would tidy both. */
  const raw = (path: string, host = `127.0.0.1:${port}`, token = TOKEN) => new Promise<{ status: number; body: string }>((resolve) => {
    request({ host: '127.0.0.1', port, path, headers: { host, 'x-factory-token': token } }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode!, body }));
    }).end();
  });
  return { base, dir, url, port, get, raw, started, done, begun };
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

test('shouldAnswerOnlyTheTailnetNamesWhenTheyAreGivenAndStillNeedTheToken', async () => {
  const s = await serve(true, ['100.64.0.9', 'box.tail1234.ts.net']);
  for (const host of ['100.64.0.9', 'box.tail1234.ts.net']) assert.equal((await s.raw('/api/runs', `${host}:${s.port}`)).status, 200, host);
  for (const host of ['127.0.0.1', 'localhost', 'box.tail1234.ts.net.evil.example', 'evil.example', '100.64.0.10'])
    assert.equal((await s.raw('/api/runs', `${host}:${s.port}`)).status, 403, host);
  assert.equal((await s.raw('/api/runs', '100.64.0.9')).status, 403); // no port: not this server
  assert.equal((await s.raw('/api/runs', `100.64.0.9:${s.port}`, 'wrong')).status, 401);
});

test('shouldAddTheQuotaForecastToASheetWaitingForApprovalOnly', async () => {
  const s = await serve();
  write(s.base, 'settings/tools.json', JSON.stringify({ roles: { definer: [{ tool: 'claude', model: 'claude-sonnet-5-5' }] }, limits: {} }));
  saveQuota(s.base, 'claude', [{ scope: 'all models', window: 'weekly', left: 65, resets: null }], 20, new Date('2026-12-23T10:00:00Z'));
  const approval = await (await s.get('/api/runs/r1')).json();
  assert.deepEqual([approval.forecast.fits, approval.forecast.readAt], [true, '2026-12-23T10:00:00.000Z']);
  saveQuota(s.base, 'claude', [{ scope: 'all models', window: 'weekly', left: 25, resets: null }], 20);
  assert.equal((await (await s.get('/api/runs/r1')).json()).forecast.fits, false);
  fakeRun(s.base, 'r2', { phase: 'shipped' });
  assert.equal((await (await s.get('/api/runs/r2')).json()).forecast, undefined);
});

test('shouldServeTheMachineViewOnlyWithTheKeyAndOnlyWhenOneWasGiven', async () => {
  const view: MachineView = { version: 'v0.1.1', latest: 'v0.1.2', health: { image: null, tools: [], problems: [], warnings: [], blocked: false } };
  const s = await serve(true, undefined, async () => view);
  assert.deepEqual(await (await s.get('/api/machine')).json(), view);
  assert.equal((await s.get('/api/machine', 'wrong')).status, 401);
  assert.equal((await (await serve()).get('/api/machine')).status, 404); // no view given: not found, nothing invented
});

test('shouldSendNosniffAndAContentSecurityPolicyOnEveryResponse', async () => {
  const s = await serve();
  for (const response of [await s.get('/'), await s.get('/api/runs'), await s.get('/api/runs', null), await s.get('/api/nothing')]) {
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-security-policy')!, /default-src 'self'.*frame-ancestors 'none'/);
    assert.match(response.headers.get('content-security-policy')!, /base-uri 'self'/); // the page's own <base>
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

async function acting(over: Parameters<typeof fakeRun>[2] = {}) {
  const s = await serve();
  fakeRun(s.base, 'r1', over);
  const version = async () => (await (await s.get('/api/runs/r1')).json()).version as string;
  const post = async (action: string, body: unknown, id = 'r1') => {
    const response = await fetch(`${s.url}/api/runs/${id}/${action}`, { method: 'POST',
      headers: { 'x-factory-token': TOKEN, 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
  const act = async (action: string, extra: object = {}) => post(action, { version: await version(), ...extra });
  return { ...s, version, post, act };
}
const escalation = (kind: Escalation['kind']) =>
  ({ phase: 'escalated' as const, escalation: { stuck: 'builder' as const, kind, question: 'q', progress: 'p' } });
const shipped = { phase: 'shipped' as const, pushed: 'dda6887' };

test('shouldStartTheMatchingCommandWhenTheRunIsWaitingForIt', async () => {
  const cases: [Parameters<typeof fakeRun>[2], string, object, string[]][] = [
    [{}, 'approve', {}, ['approve', '--run', '--', 'r1']],
    [escalation('faulty-test'), 'approve', {}, ['approve', '--run', '--', 'r1']],
    [escalation('question'), 'answer', { text: 'yes' }, ['answer', '--', 'r1', 'yes']],
    [escalation('limit'), 'answer', { text: 'go', addRuns: 5, addHours: 2 }, ['answer', '--add-runs=5', '--add-hours=2', '--', 'r1', 'go']],
    [escalation('unsure'), 'answer', { text: 'ok', rulings: { 1: 'pass', 2: 'fail' } }, ['answer', '--rule=1=pass', '--rule=2=fail', '--', 'r1', 'ok']],
    [escalation('builds'), 'answer', { text: 'again', redefine: true }, ['answer', '--redefine', '--', 'r1', 'again']],
    [escalation('builds'), 'recheck', {}, ['recheck', '--', 'r1']],
    [escalation('protected'), 'ship', {}, ['ship', '--', 'r1']],
    [escalation('ship'), 'ship', {}, ['ship', '--', 'r1']],
    [{ ...escalation('ship'), pushed: 'dda6887' }, 'rollback', {}, ['rollback', '--', 'r1']],
    [shipped, 'rollback', {}, ['rollback', '--', 'r1']],
    [shipped, 'verdict', { verdict: 'yes' }, ['verdict', '--', 'r1', 'yes']],
    [{ phase: 'building' }, 'resume', {}, ['run', '--', 'r1']],
    [escalation('ship'), 'try', {}, ['try', '--', 'r1']],
    [shipped, 'untry', {}, ['untry']],
  ];
  for (const [state, action, extra, argv] of cases) {
    const s = await acting(state);
    assert.deepEqual(await s.act(action, extra), { status: 202, body: { started: true } }, action);
    assert.deepEqual(s.started, [['r1', action, argv]], action);
  }
});

test('shouldRefuseWhenTheRunIsNotWaitingForThatAction', async () => {
  for (const [state, action, extra] of [
    [{}, 'ship', {}], [escalation('question'), 'approve', {}], [escalation('question'), 'ship', {}],
    [shipped, 'resume', {}], [{ phase: 'building' }, 'verdict', { verdict: 'yes' }],
  ] as const) {
    const s = await acting(state);
    assert.equal((await s.act(action, extra)).status, 409, action);
    assert.deepEqual(s.started, []);
  }
});

test('shouldRefuseAndStartNothingWhenTheSheetIsStale', async () => {
  const s = await acting(escalation('protected'));
  const old = await s.version();
  fakeRun(s.base, 'r1', { ...escalation('protected'), commit: 'newer' });
  const r = await s.post('ship', { version: old });
  assert.equal(r.status, 409);
  assert.match(r.body.reason, /changed since/);
  assert.equal((await s.post('ship', {})).status, 409);
  assert.deepEqual(s.started, []);
});

test('shouldRefuseTheSecondClickUntilTheFirstProcessEnds', async () => {
  const s = await acting(escalation('protected'));
  assert.equal((await s.act('ship')).status, 202);
  const second = await s.act('ship');
  assert.equal(second.status, 409);
  assert.match(second.body.reason, /already/);
  assert.equal((await s.act('aside', { aside: true })).status, 409);
  s.done[0]!();
  assert.equal((await s.act('ship')).status, 202);
});

test('shouldRefuseWhenAnotherProcessHoldsTheRun', async () => {
  const s = await acting(escalation('protected'));
  takeLock(join(s.base, 'runs/r1'));
  assert.equal((await s.act('ship')).status, 409);
  assert.deepEqual(s.started, []);
});

test('shouldPassTextUnchangedWhenItStartsWithDashesOrHoldsQuotesAndNewlines', async () => {
  const text = '--redefine "it\'s" $(x)\nsecond line';
  const s = await acting(escalation('question'));
  await s.act('answer', { text });
  const parsed = parseArgs({ args: s.started[0]![2], allowPositionals: true, options: OPTIONS });
  assert.deepEqual(parsed.positionals, ['answer', 'r1', text]);
  assert.equal(parsed.values.redefine, undefined);
});

test('shouldRefuseARollbackWhenNothingWasPushed', async () => {
  const s = await acting({ phase: 'preview' });
  assert.equal((await s.act('rollback')).status, 409);
});

test('shouldRefuseABadBody', async () => {
  const s = await acting(escalation('question'));
  const version = await s.version();
  for (const body of ['not json', 'x'.repeat(70_000), '[]', 'null'])
    assert.equal((await s.post('answer', body)).status, 400, body.slice(0, 10));
  for (const extra of [{}, { text: '' }, { text: 5 }, { text: 'a', addRuns: -1 }, { text: 'a', addRuns: '3' },
    { text: 'a', rulings: { x: 'pass' } }, { text: 'a', rulings: { 1: 'maybe' } }])
    assert.equal((await s.post('answer', { version, ...extra })).status, 400, JSON.stringify(extra));
  assert.equal((await s.post('answer', { version, text: 'a' }, 'nope')).status, 404);
  assert.equal((await s.post('explode', { version })).status, 404);
  assert.deepEqual(s.started, []);
});

test('shouldNeedTheTokenToAct', async () => {
  const s = await acting(escalation('protected'));
  const response = await fetch(`${s.url}/api/runs/r1/ship`, { method: 'POST', body: '{}' });
  assert.equal(response.status, 401);
  assert.deepEqual(s.started, []);
});

test('shouldAnswerWithoutTouchingDoneWhenAnApprovalIsSentBack', async () => {
  const s = await acting();
  assert.equal((await s.act('answer', { text: '--also on phone', redefine: true, addRuns: 3 })).status, 202);
  assert.equal(readFileSync(join(s.base, 'runs/r1/done/done.md'), 'utf8'), 'it works');
  assert.deepEqual(s.started, [['r1', 'answer', ['answer', '--', 'r1', '--also on phone']]]);
});

test('shouldSetARunAsideWithoutStartingAnything', async () => {
  const s = await acting();
  assert.equal((await s.act('aside', { aside: true })).status, 202);
  assert.equal((await (await s.get('/api/runs')).json())[0].aside, true);
  assert.deepEqual(s.started, []);
});

test('shouldKeepTheOutputAndTheExitCodeOfTheCommandItStarts', async () => {
  const base = root();
  const dir = fakeRun(base, 'r1');
  write(base, 'src/cli.ts', "console.log('got', ...process.argv.slice(2)); process.exitCode = 1;");
  write(base, 'package.json', '{"type":"module"}');
  write(dir, 'action.json', '{"action":"old","code":1}');
  await new Promise<void>((resolve) => starter(base, base)('r1', 'ship', ['ship', '--', 'r1'], resolve));
  assert.match(readFileSync(join(dir, 'console.log'), 'utf8'), /got ship -- r1/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'action.json'), 'utf8')), { action: 'ship', code: 1 });
});

test('shouldNotBlockARunWhenStartingItsCommandThrows', async () => {
  const base = root();
  fakeRun(base, 'r1', escalation('protected'));
  let fail = true;
  const server = createServer({ root: base, code: base, token: TOKEN, dist: base,
    start: () => { if (fail) throw new Error('spawn failed'); }, begin: () => {} });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/runs/r1`;
  const headers = { 'x-factory-token': TOKEN };
  const { version } = await (await fetch(url, { headers })).json();
  const ship = () => fetch(`${url}/ship`, { method: 'POST', headers, body: JSON.stringify({ version }) });
  const first = await ship();
  assert.deepEqual([first.status, (await first.json()).reason], [500, 'the command could not be started']);
  fail = false;
  assert.equal((await ship()).status, 202);
});

test('shouldRefuseTextThatCannotBeAnArgument', async () => {
  const s = await acting(escalation('question'));
  assert.equal((await s.act('answer', { text: 'a\u0000b' })).status, 400);
  assert.deepEqual(s.started, []);
});

test('shouldStopABusyRunWhileItsOwnCommandRuns', async () => {
  const s = await acting(escalation('protected'));
  const old = await s.version();
  assert.equal((await s.act('ship')).status, 202);
  takeLock(join(s.base, 'runs/r1'));
  assert.equal((await s.post('stop', { version: old })).status, 202);
  assert.deepEqual(s.started[1], ['r1', 'stop', ['stop', '--', 'r1']]);
  assert.match((await s.post('stop', { version: old })).body.reason, /already/);
});

test('shouldRefuseToStopWhenTheRunCannotBeStopped', async () => {
  const s = await acting({ ...escalation('ship'), pushed: 'dda6887' });
  assert.equal((await s.act('stop')).status, 409);
  assert.deepEqual(s.started, []);
});

test('shouldStartANewRunOnlyForAProjectWhoseRepositoryIsBesideTheFactory', async () => {
  const s = await serve();
  write(s.base, 'projects/app.json', '{}');
  write(s.base, 'projects/ghost.json', '{}');
  mkdirSync(join(dirname(s.base), 'app', '.git'), { recursive: true });
  const post = (body: object) => fetch(`${s.url}/api/new`, { method: 'POST', headers: { 'x-factory-token': TOKEN }, body: JSON.stringify(body) });
  assert.deepEqual(await (await s.get('/api/projects')).json(), ['app']);
  for (const bad of [{ project: 'ghost', goal: 'x' }, { project: '../app', goal: 'x' }, { project: 'app', goal: '  ' }, {}])
    assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual(s.begun, []);
  assert.equal((await post({ project: 'app', goal: ' --fix it ' })).status, 202);
  assert.deepEqual(s.begun, [['new', '--project', 'app', '--', join(dirname(s.base), 'app'), '--fix it']]);
});

test('shouldFindAProjectsRepositoryWhereItsRepoSettingSaysWhenItIsGiven', async () => {
  const s = await serve();
  const elsewhere = join(dirname(s.base), 'elsewhere-repo');
  mkdirSync(join(elsewhere, '.git'), { recursive: true });
  write(s.base, 'projects/app.json', JSON.stringify({ repo: elsewhere }));
  assert.deepEqual(await (await s.get('/api/projects')).json(), ['app']);
  await fetch(`${s.url}/api/new`, { method: 'POST', headers: { 'x-factory-token': TOKEN }, body: JSON.stringify({ project: 'app', goal: 'go' }) });
  assert.deepEqual(s.begun, [['new', '--project', 'app', '--', elsewhere, 'go']]);
});

test('shouldServeTheRecordWithAllBandsAndEachRunsTouches', async () => {
  const s = await serve();
  const body = await (await s.get('/api/record')).json();
  assert.deepEqual(body.bands.map((b: { band: string }) => b.band), ['0-49', '50-79', '80-89', '90-100', 'none']);
  assert.deepEqual(body.runs.map((r: { id: string; project: string }) => [r.id, r.project]), [['r1', 'piano-coach']]);
  assert.equal((await s.get('/api/record', null)).status, 401);
});

test('shouldServeTheLastQuotaReadingsOnlyWithTheKey', async () => {
  const s = await serve();
  assert.deepEqual(await (await s.get('/api/quota')).json(), { reserve: null, tools: [] });
  saveQuota(s.base, 'claude', [{ scope: 'all models', window: 'weekly', left: 71, resets: 'Dec 26' }], 20);
  const body = await (await s.get('/api/quota')).json();
  assert.deepEqual([body.reserve, body.tools[0].tool, body.tools[0].windows[0].left], [20, 'claude', 71]);
  assert.equal((await s.get('/api/quota', null)).status, 401);
});
