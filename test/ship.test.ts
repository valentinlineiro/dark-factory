import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAttack, parseConfidence, parseRulings, protectedChanges, PROTECTED, type Change } from '../src/domain/ship.ts';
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
