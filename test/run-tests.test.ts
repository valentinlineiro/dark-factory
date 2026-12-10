import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = readFileSync(new URL('../image/run-tests.sh', import.meta.url), 'utf8');

// Notes that it started, waits for the other screen, and says whether they ran at the same time.
const FAKE = `#!/usr/bin/env bash
for a in "$@"; do case "$a" in --project=*) p="\${a#--project=}";; esac; done
other=phone; [ "$p" = phone ] && other=ipad
touch "$MARKS/started-$p"
seen=alone
for i in $(seq 30); do [ -e "$MARKS/started-$other" ] && { seen=overlapped; break; }; sleep 0.1; done
echo "$p first"; sleep 0.2; echo "$p $seen" >&2
[ "\${CRASH:-}" = "$p" ] && exit 1
echo '{}' > "$PLAYWRIGHT_JSON_OUTPUT_NAME"
`;

/** Runs the real script on the host, its container folders replaced by temporary ones. */
function runScript(env: Record<string, string>) {
  const base = mkdtempSync(join(tmpdir(), 'df-screens-'));
  const dir = (name: string) => { mkdirSync(join(base, name)); return join(base, name); };
  const e2e = join(base, 'e2e'), checks = dir('checks'), factory = dir('factory'), results = dir('results');
  const bin = dir('bin'), marks = dir('marks');
  writeFileSync(join(factory, 'playwright.config.ts'), '');
  writeFileSync(join(bin, 'playwright'), FAKE);
  chmodSync(join(bin, 'playwright'), 0o755);
  const moved = script.replaceAll('/tmp/e2e', e2e).replaceAll('/checks', checks)
    .replaceAll('/factory', factory).replaceAll('"/results', `"${results}`);
  const r = spawnSync('bash', ['-c', moved], { encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, BASE_URL: 'data:text/plain,ok', MARKS: marks, ...env } });
  return { status: r.status, stdout: r.stdout, reports: readdirSync(results).filter((f) => f.endsWith('.json')).sort() };
}

test('shouldRunBothScreensAtOnceWhenAskedTo', () => {
  const r = runScript({ SIDE_BY_SIDE: '1' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /ipad first\nipad overlapped\nphone first\nphone overlapped/);
  assert.deepEqual(r.reports, ['report-ipad.json', 'report-phone.json']);
});

test('shouldRunOneScreenAfterTheOtherWhenNotAsked', () => {
  const r = runScript({});
  assert.match(r.stdout, /ipad first[\s\S]*phone first/);
  assert.doesNotMatch(r.stdout, /ipad overlapped/);
  assert.deepEqual(r.reports, ['report-ipad.json', 'report-phone.json']);
});

test('shouldKeepTheOtherScreensReportAndOutputWhenOneCrashes', () => {
  const r = runScript({ SIDE_BY_SIDE: '1', CRASH: 'ipad' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /phone overlapped/);
  assert.deepEqual(r.reports, ['report-phone.json']);
});

test('shouldRunOnlyTheScreensTheProjectListsWhenItListsThem', () => {
  const r = runScript({ VIEWPORTS: 'desktop phone-portrait' });
  assert.deepEqual(r.reports, ['report-desktop.json', 'report-phone-portrait.json']);
});
