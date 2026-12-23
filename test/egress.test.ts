import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ensureEgress } from '../src/adapters/docker.ts';

// A docker that only records what it was asked and answers the proxy's inspect with what the test says.
const withDocker = (proxy: string, then: () => void): string[] => {
  const dir = mkdtempSync(join(tmpdir(), 'df-egress-'));
  const log = join(dir, 'calls');
  writeFileSync(join(dir, 'docker'), `#!/bin/bash
echo "$*" >> "${log}"
case "$*" in
  inspect*df.allow*) [ -n "$PROXY" ] && echo "$PROXY" || exit 1;;
  *NetworkSettings*) echo '{"df-agents":{}}';;
esac
`);
  chmodSync(join(dir, 'docker'), 0o755);
  writeFileSync(log, '');
  const before = { PATH: process.env.PATH, PROXY: process.env.PROXY };
  process.env.PATH = `${dir}:${before.PATH}`; process.env.PROXY = proxy;
  try { then(); } finally { process.env.PATH = before.PATH; if (before.PROXY === undefined) delete process.env.PROXY; else process.env.PROXY = before.PROXY; }
  return readFileSync(log, 'utf8').split('\n').filter(Boolean);
};
const started = (calls: string[]) => calls.some((c) => c.startsWith('run -d --name df-egress'));

test('shouldLeaveTheProxyAloneWhenItRunsForThisReleaseAndList', () => {
  const calls = withDocker(`a.com,b.com running ${resolve('/rel/v2/image')}`, () => ensureEgress('/rel/v2/image', ['a.com', 'b.com']));
  assert.equal(started(calls), false);
});

test('shouldRecreateTheProxyWhenItWasMadeForAnotherReleaseDirectory', () => {
  const calls = withDocker(`a.com running ${resolve('/rel/v1/image')}`, () => ensureEgress('/rel/v2/image', ['a.com']));
  assert.equal(started(calls), true);
  assert.ok(calls.some((c) => c.includes(`-v ${resolve('/rel/v2/image')}:/factory:ro`) && c.includes(`--label df.dir=${resolve('/rel/v2/image')}`)));
});

test('shouldRecreateTheProxyWhenItIsRestartingInsteadOfRunning', () => {
  const calls = withDocker(`a.com restarting ${resolve('/rel/v2/image')}`, () => ensureEgress('/rel/v2/image', ['a.com']));
  assert.equal(started(calls), true);
});

test('shouldRecreateTheProxyWhenItWasMadeBeforeTheDirectoryWasRecorded', () => {
  const calls = withDocker('a.com true', () => ensureEgress('/rel/v2/image', ['a.com']));
  assert.equal(started(calls), true);
});

test('shouldCreateTheProxyWhenThereIsNone', () => {
  assert.equal(started(withDocker('', () => ensureEgress('/rel/v2/image', ['a.com']))), true);
});
