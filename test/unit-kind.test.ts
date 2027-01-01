import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { kindNote, viewportsOf, withApp, type Project } from '../src/application/verify.ts';

const base: Project = {
  install: 'npm ci', checks: [{ cmd: 'npm test' }], serve: 'node server.js',
  url: 'http://127.0.0.1:3000', testFiles: ['.test.ts'], configFiles: ['package.json'],
};

test('shouldReturnUnitViewportAndPromptsForUnitKind', () => {
  const unit: Project = { ...base, kind: 'unit' };
  assert.deepEqual(viewportsOf(unit), ['unit']);
  assert.deepEqual(viewportsOf({ ...base, kind: 'api' }), ['api']);
  assert.deepEqual(viewportsOf(base), ['ipad', 'phone']);

  const [definerNote] = kindNote(unit);
  assert.match(definerNote, /node:test/);
  assert.match(definerNote, /Never import `@playwright\/test`/);

  const [reviewNote] = kindNote(unit, 'api-review.md');
  assert.match(reviewNote, /single test run \(`unit`\)/);

  assert.deepEqual(kindNote(base), []);
});

test('shouldRunUnitContainerWithoutStartingServeApp', async () => {
  const calls: { name: string; argv: string[]; mounts: { path: string; readOnly: boolean }[] }[] = [];
  const removed: string[] = [];
  const ran = await withApp({
    run: async (req) => {
      calls.push({ name: req.name, argv: req.argv, mounts: req.mounts });
      return { code: 0, stdout: 'ok', stderr: '', ms: 1, timedOut: false };
    },
    remove: (name) => removed.push(name),
    home: () => ({ path: '/tmp/home', dispose: () => {} }),
    judgePicks: [],
  }, 'run1', '/host/src', { ...base, kind: 'unit' }, (run) => run('/host/tests', '/host/results'));

  assert.ok('value' in ran);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'df-run1-unit');
  assert.deepEqual(calls[0].argv, ['bash', '/factory/run-unit-tests.sh']);
  assert.equal(calls[0].mounts.find((m) => m.path === '/src')?.readOnly, true);
  assert.equal(removed.length, 0);
});

test('shouldWritePlaywrightCompatibleReportFromNodeTest', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-unit-'));
  const checks = join(root, 'checks'), results = join(root, 'results'), unitTmp = join(root, 'tmp');
  const factoryImg = new URL('../image', import.meta.url).pathname;
  mkdirSync(checks, { recursive: true });
  mkdirSync(results, { recursive: true });
  writeFileSync(join(checks, 'sample.test.ts'), [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('passes cleanly', () => { assert.equal(2 + 2, 4); });",
    "test('fails loudly', () => { assert.equal(2 + 2, 5); });",
    "test('skipped case', { skip: true }, () => {});",
  ].join('\n'));

  const script = readFileSync(join(factoryImg, 'run-unit-tests.sh'), 'utf8')
    .replaceAll('/checks', checks)
    .replaceAll('/results', results)
    .replaceAll('/factory', factoryImg);
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, UNIT_TMP: unitTmp } });
  assert.equal(r.status, 0, r.stderr);

  const report = JSON.parse(readFileSync(join(results, 'report-unit.json'), 'utf8'));
  const byTitle = Object.fromEntries(report.specs.map((s: { title: string; tests: { status: string }[] }) => [s.title, s.tests[0].status]));
  assert.equal(byTitle['passes cleanly'], 'expected');
  assert.equal(byTitle['fails loudly'], 'unexpected');
  assert.equal(byTitle['skipped case'], 'skipped');
  assert.deepEqual(report.errors, []);
});
