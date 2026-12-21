import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAttack, parseConfidence, parseRulings, protectedChanges, PROTECTED, secretsExposure, shipRefusal, type Change } from '../src/domain/ship.ts';
import { githubRemote } from '../src/adapters/github.ts';
import { InvalidOutput } from '../src/domain/criteria.ts';

const attackTest = (file = 'a.spec.ts', title = 'later pages follow') => ({ file, title, code: `test('${title}', () => {})` });
const change = (path: string, over: Partial<Change> = {}): Change => ({ path, added: false, binary: false, special: false, ...over });
const listed = (path: string, extra: string[] = []) => protectedChanges([change(path)], extra).length === 1;

test('shouldReadNoConfidenceWhenItIsNotAWholeNumberFrom0To100', () => {
  for (const confidence of ['95%', '95', 101, -1, 79.6, undefined, null])
    assert.equal(parseConfidence({ confidence }).confidence, null, String(confidence));
  for (const confidence of [0, 80, 100]) assert.equal(parseConfidence({ confidence }).confidence, confidence);
  assert.deepEqual(parseConfidence({ confidence: 90, unchecked: ['audio', 7], concerns: 'x' }),
    { confidence: 90, unchecked: ['audio'], concerns: [] });
});

test('shouldRejectAnAttackTestOutsideItsFolder', () => {
  assert.equal(parseAttack({ tests: [attackTest()] }).tests.length, 1);
  for (const tests of [
    [], [attackTest('../x.spec.ts')], [attackTest('x.ts')], [{ ...attackTest(), code: 'nothing' }],
    [1, 2, 3, 4, 5, 6].map((n) => attackTest(`t${n}.spec.ts`, `t${n}`)),
    [attackTest('a.spec.ts', 'one'), attackTest('a.spec.ts', 'two')],
    [attackTest('a.spec.ts', 'same'), attackTest('b.spec.ts', 'same')],
  ]) assert.throws(() => parseAttack({ tests }), InvalidOutput, JSON.stringify(tests));
});

test('shouldTreatAMissingRulingAsUnsure', () => {
  const out = parseRulings({ rulings: [{ file: 'a.spec.ts', ruling: 'real' }, { file: 'b.spec.ts', ruling: 'maybe' }] },
    ['a.spec.ts', 'b.spec.ts', 'c.spec.ts']);
  assert.deepEqual(out, { 'a.spec.ts': 'real', 'b.spec.ts': 'unsure', 'c.spec.ts': 'unsure' });
  assert.throws(() => parseRulings({ ok: true }, []), InvalidOutput);
});

test('shouldProtectWorkflowsDependenciesCloudflareMigrationsAndScores', () => {
  for (const path of ['.github/workflows/deploy.yml', 'package.json', 'web/package.json', 'package-lock.json',
    'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', '.npmrc', 'wrangler.jsonc', 'api/wrangler.toml',
    '.env', 'web/.env.production', '.dev.vars', '.wrangler/deploy/config.json', 'migrations/0004_x.sql', 'db/migrations/a/b.sql', 'book.pdf', 'public/Song.MXL', 'a/b.musicxml', 'score.xml'])
    assert.ok(listed(path), path);
  for (const path of ['src/app/app.ts', 'docs/github.md', 'src/migrations.ts', 'my-package.json', 'DESIGN.md'])
    assert.ok(!listed(path), path);
  assert.ok(PROTECTED.length > 0);
});

test('shouldProtectNewBinaryFilesAndLinks', () => {
  assert.deepEqual(protectedChanges([
    change('new.png', { added: true, binary: true }), change('old.png', { binary: true }), change('link', { special: true }),
  ], []), ['new.png', 'link']);
});

test('shouldAddTheProjectsOwnProtectedPaths', () => {
  assert.ok(listed('worker/auth.ts', ['worker/**']));
  assert.ok(!listed('src/worker/auth.ts', ['worker/**']));
});

const workflow = (deploy: string) => `name: d\non: push\njobs:\n  verify:\n    steps:\n      - run: npm test\n  deploy:\n    env:\n      T: \${{ secrets.CLOUDFLARE_API_TOKEN }}\n    steps:\n${deploy}`;
const exposed = (deploy: string) => secretsExposure({ 'd.yml': workflow(deploy) });

test('shouldAcceptADeployJobThatRunsNoCodeFromTheChange', () => {
  assert.deepEqual(exposed('      - uses: actions/checkout@v4\n      - run: npm ci --ignore-scripts\n      - run: npx wrangler deploy --config wrangler.jsonc\n'), []);
});

test('shouldRefuseASecretBesideCodeTheChangeControls', () => {
  for (const step of ['npm ci', 'npm run build', 'npm test', 'node scripts/make.ts', 'python3 tools/x.py', './deploy.sh', 'yarn build'])
    assert.equal(exposed(`      - run: ${step}\n`).length, 1, step);
  assert.equal(exposed('      - uses: ./.github/actions/deploy\n').length, 1);
});

test('shouldLeaveAJobWithoutASecretAlone', () => {
  assert.deepEqual(secretsExposure({ 'd.yml': 'jobs:\n  verify:\n    steps:\n      - run: npm test\n  deploy:\n    steps:\n      - run: node a.ts\n' }), []);
  assert.equal(secretsExposure({ 'd.yml': 'jobs:\n  d:\n    secrets: inherit\n    steps:\n      - run: npm test\n' }).length, 1);
  assert.deepEqual(secretsExposure({ 'd.yml': 'jobs:\n  d:\n    env:\n      T: ${{ secrets.GITHUB_TOKEN }}\n    steps:\n      - run: npm test\n' }), []);
});

test('shouldRefuseToShipWhenTheRepositoryIsNotOnTheAllowlist', () => {
  const allowed = ['me/piano-coach'];
  for (const url of ['https://github.com/me/piano-coach.git', 'git@github.com:Me/Piano-Coach.git', 'https://github.com/me/piano-coach'])
    assert.equal(shipRefusal(url, allowed), null, url);
  for (const url of ['https://github.com/me/meridian.git', 'https://github.com/me/agent-hub', 'https://github.com/me/piano-coach-evil.git',
    'https://github.com/other/piano-coach.git', 'https://example.com/me/piano-coach.git',
    'https://evil.example/github.com/me/piano-coach.git', 'https://github.com.evil.example/me/piano-coach.git', 'http://github.com/me/piano-coach.git',
    'https://github.com/me/piano-coach/../other.git', ''])
    assert.match(shipRefusal(url, allowed) ?? '', /not on the factory's shipping allowlist/, url);
  assert.match(shipRefusal('https://github.com/me/meridian.git') ?? '', /allowlist/); // the real list holds neither hub-governed repo
});

test('shouldRefuseToMakeAShippingCommitWhenTheRemoteIsNotOnTheAllowlist', () => {
  const remote = githubRemote('/nonexistent', 'https://github.com/valentinlineiro/meridian.git', 'main', 'deploy.yml');
  assert.throws(() => remote.squash('a', 'b', 'm'), /allowlist/);
});
