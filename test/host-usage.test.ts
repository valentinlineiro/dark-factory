import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onHost, onPath } from '../src/adapters/host-usage.ts';

test('shouldNotLetTheFactorysApiKeyReachTheToolItAsksForItsUsage', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-test-secret'; // what keys.env puts in the factory's own environment
  try { assert.equal((await onHost([process.execPath, '-e', 'console.log(process.env.ANTHROPIC_API_KEY ?? "none")'])).trim(), 'none'); }
  finally { delete process.env.ANTHROPIC_API_KEY; }
});

test('shouldSayWhyWhenTheToolIsMissingFailsOrTakesTooLong', async () => {
  await assert.rejects(onHost(['df-no-such-tool']), /df-no-such-tool not found on the PATH of this process/);
  await assert.rejects(onHost([process.execPath, '-e', 'console.error("boom"); process.exit(3)']), /exit 3: boom/);
  await assert.rejects(onHost([process.execPath, '-e', 'setTimeout(() => {}, 5000)'], 100), /timed out/);
});

test('shouldFindAProgramOnThePathWithoutStartingIt', () => {
  assert.equal(onPath('node', nodeDir()), true);
  assert.equal(onPath('df-no-such-tool', nodeDir()), false);
  assert.equal(onPath('node', ''), false);
});
function nodeDir() { return process.execPath.replace(/\/node$/, ''); }

test('shouldKeepWhatTheToolSaysOnStderrBecauseThatIsWhereClaudeWarnsThatItsSignInIsEnding', async () => {
  const out = await onHost([process.execPath, '-e', 'console.error("Warning: this sign-in ends between 2026-12-26 and 2026-12-29"); console.log("Current week (all models): 33% used")']);
  assert.match(out, /sign-in ends between/);
  assert.match(out, /Current week/);
});
