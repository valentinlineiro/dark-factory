// Runs the real container paths that the unit tests fake: needs Docker, the dark-factory image and (for the
// egress test) the internet. `npm run smoke`. The egress proxy and network are left running, as a real run leaves them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_ENV, AGENT_NETWORK, ensureEgress, removeContainer, runContainer } from '../src/adapters/docker.ts';
import { withApp, type Project, type VerifyDeps } from '../src/application/verify.ts';

const root = new URL('..', import.meta.url).pathname;
const settings = JSON.parse(readFileSync(join(root, 'settings/tools.json'), 'utf8'));
const request = { mounts: [], workdir: '/tmp', timeoutMs: 120_000 };
/** A folder the container's user (1000) can read and write, whoever runs this. */
const open = (...parts: string[]) => { const d = mkdtempSync(join(tmpdir(), 'df-smoke-')); chmodSync(d, 0o777); return parts.length ? join(d, ...parts) : d; };

test('shouldCapMemoryAndSwapOfAContainerWhenAMemoryLimitIsGiven', async () => {
  const r = await runContainer({ ...request, name: 'df-smoke-memory', memory: '1g',
    argv: ['cat', '/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory.swap.max'] });
  assert.deepEqual([r.code, r.stdout.trim().split('\n')], [0, ['1073741824', '0']], r.stderr);
});

test('shouldDropEveryCapabilityAndForbidNewPrivilegesInAContainer', async () => {
  const r = await runContainer({ ...request, name: 'df-smoke-caps', argv: ['grep', '-E', '^(CapEff|NoNewPrivs)', '/proc/self/status'] });
  assert.match(r.stdout, /CapEff:\s+0000000000000000/);
  assert.match(r.stdout, /NoNewPrivs:\s+1/);
});

test('shouldRunAnApiProjectsTestsAgainstTheServedAppWithNoBrowser', async () => {
  const src = open(), tests = open(), results = open();
  writeFileSync(join(src, 'server.js'), "require('http').createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ ok: true })); }).listen(4301);");
  writeFileSync(join(tests, 'a.spec.ts'), `import { test, expect } from '@playwright/test';
    test('answers ok', async ({ request }) => { const r = await request.get('/ping'); expect(r.status()).toBe(200); expect(await r.json()).toEqual({ ok: true }); });`);
  const project: Project = { kind: 'api', install: 'true', checks: [], serve: 'node server.js', url: 'http://localhost:4301', testFiles: [], configFiles: [] };
  const deps: VerifyDeps = { run: runContainer, remove: removeContainer, home: () => ({ path: '', dispose: () => {} }), judgePicks: [] };
  try {
    const ran = await withApp(deps, 'smoke', src, project, (run) => run(tests, results));
    assert.ok('value' in ran, 'the app did not start');
    assert.equal(ran.value.code, 0, ran.value.stdout + ran.value.stderr);
    const { stats } = JSON.parse(readFileSync(join(results, 'report-api.json'), 'utf8'));
    assert.deepEqual([stats.expected, stats.unexpected], [1, 0]);
  } finally { for (const d of [src, tests, results]) try { rmSync(d, { recursive: true, force: true }); } catch { /* owned by the container's user */ } }
});

test('shouldReachOnlyTheAllowedHostsFromAnAgentContainer', async () => {
  ensureEgress(join(root, 'image'), settings.egress);
  const fetches = (env: Record<string, string>) => runContainer({ ...request, name: 'df-smoke-egress', network: AGENT_NETWORK, env,
    argv: ['node', '-e', `(async () => { const t = async (u) => { try { return (await fetch(u, { signal: AbortSignal.timeout(15000) })).status; } catch { return 'refused'; } };
      console.log(JSON.stringify({ listed: await t('https://registry.npmjs.org/'), unlisted: await t('https://example.com/') })); })()`] });
  const proxied = JSON.parse((await fetches(AGENT_ENV)).stdout.trim().split('\n').at(-1)!);
  assert.ok(typeof proxied.listed === 'number' && proxied.listed < 500, `a listed host answers: ${proxied.listed}`);
  assert.equal(proxied.unlisted, 'refused');
  const direct = JSON.parse((await fetches({})).stdout.trim().split('\n').at(-1)!);
  assert.deepEqual(direct, { listed: 'refused', unlisted: 'refused' }); // no proxy, no way out
});
