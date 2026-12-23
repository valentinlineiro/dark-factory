import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const compile = () => {
  const out = join(mkdtempSync(join(tmpdir(), 'df-compile-')), 'src');
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/compile.ts', out]);
  return out;
};
const env = { ...process.env, FACTORY_HOME: mkdtempSync(join(tmpdir(), 'df-home-')) };
cpSync('settings', join(env.FACTORY_HOME, 'settings'), { recursive: true });

test('shouldRunTheCompiledCliWithoutAnyTypeScriptLeft', () => {
  const out = compile();
  for (const file of readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
    assert.match(file.name, /\.js$/);
    assert.doesNotMatch(readFileSync(join(file.parentPath, file.name), 'utf8'), /\.ts['"`]/, file.name);
  }
  assert.ok(statSync(join(out, 'cli.js')).mode & 0o100, 'cli.js is executable, `factory` links to it');
  const home = spawnSync(process.execPath, [join(out, 'cli.js'), 'home'], { env, encoding: 'utf8' });
  assert.equal(home.status, 0, home.stderr);
  assert.equal(home.stdout.trim(), env.FACTORY_HOME);
});

test('shouldLoadTheCompiledStepsAndTheWebServerThatTheCliImportsOnDemand', () => {
  const out = compile();
  const refused = spawnSync(process.execPath, [join(out, 'cli.js'), 'approve', 'no-such-run'], { env, encoding: 'utf8' });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /no-such-run/); // it got as far as the steps, which looked for the run
  const server = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(join(out, 'web/server.js'))}); await import(${JSON.stringify(join(out, 'web/start.js'))})`], { encoding: 'utf8' });
  assert.equal(server.status, 0, server.stderr);
});
