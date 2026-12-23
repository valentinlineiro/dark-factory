import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onHost } from '../src/adapters/host-usage.ts';

test('shouldNotLetTheFactorysApiKeyReachTheToolItAsksForItsUsage', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-test-secret'; // what keys.env puts in the factory's own environment
  try { assert.equal((await onHost([process.execPath, '-e', 'console.log(process.env.ANTHROPIC_API_KEY ?? "none")'])).trim(), 'none'); }
  finally { delete process.env.ANTHROPIC_API_KEY; }
});

test('shouldSayWhyWhenTheToolIsMissingFailsOrTakesTooLong', async () => {
  await assert.rejects(onHost(['df-no-such-tool']), /df-no-such-tool is not installed on this machine/);
  await assert.rejects(onHost([process.execPath, '-e', 'console.error("boom"); process.exit(3)']), /exit 3: boom/);
  await assert.rejects(onHost([process.execPath, '-e', 'setTimeout(() => {}, 5000)'], 100), /timed out/);
});
