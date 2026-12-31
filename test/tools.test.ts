import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toolCommand, prepareHome, unauthenticated, type ToolName } from '../src/adapters/tools.ts';
import { onStop, popupScript, printable } from '../src/adapters/notify.ts';
import { spawnSync } from 'node:child_process';
import { dockerArgs } from '../src/adapters/docker.ts';

const tools: ToolName[] = ['claude', 'agy', 'opencode'];
const goal = "it's $(rm -rf /)\n`now` \"quoted\"";

test('shouldPassTheGoalAsOneArgumentWhenItContainsShellCharacters', () => {
  for (const tool of tools) {
    const argv = toolCommand(tool, 'm', goal, [], 'write');
    assert.equal(argv.filter((a) => a === goal).length, 1, tool);
    const docker = dockerArgs({ name: 'n', argv, mounts: [], workdir: '/work', timeoutMs: 1 });
    assert.ok(docker.includes(goal), tool);
  }
});

test('shouldMountReadOnlyAndDropPrivilegesWhenBuildingDockerArguments', () => {
  const args = dockerArgs({ name: 'n', argv: ['x'], mounts: [{ host: '/h', path: '/p', readOnly: true }], workdir: '/w', timeoutMs: 1 });
  assert.ok(args.includes('/h:/p:ro'));
  assert.ok(args.includes('--cap-drop=ALL'));
  assert.ok(args.includes('--security-opt=no-new-privileges'));
});

test('shouldGiveAReadOnlyRoleNoWritePermission', () => {
  assert.ok(toolCommand('claude', 'm', 'p', [], 'read').includes('Read,Glob,Grep'));
  // Without this, reads outside the working folder (the login) are not auto-approved.
  assert.ok(!toolCommand('claude', 'm', 'p', [], 'read').includes('--dangerously-skip-permissions'));
  assert.ok(!toolCommand('opencode', 'm', 'p', [], 'read').includes('--auto'));
});

test('shouldMountOnlyTheChosenToolsLoginAndKeepNothingElseTheAgentWrote', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-'));
  mkdirSync(join(root, 'logins/claude/.claude'), { recursive: true });
  mkdirSync(join(root, 'logins/agy'), { recursive: true });
  writeFileSync(join(root, 'logins/claude/.claude/.credentials.json'), 'old');
  writeFileSync(join(root, 'logins/agy/secret'), 'other');

  const home = prepareHome(root, 'claude');
  assert.notEqual(home.path, join(root, 'logins/claude'));
  assert.equal(existsSync(join(home.path, 'secret')), false);
  writeFileSync(join(home.path, '.claude/.credentials.json'), 'refreshed');
  writeFileSync(join(home.path, '.claude/settings.json'), 'planted hook');
  home.dispose();

  assert.equal(readFileSync(join(root, 'logins/claude/.claude/.credentials.json'), 'utf8'), 'refreshed');
  assert.equal(existsSync(join(root, 'logins/claude/.claude/settings.json')), false);
  assert.equal(existsSync(home.path), false);
});

test('shouldNotCopyBackACredentialThatBecameASymlink', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-'));
  mkdirSync(join(root, 'logins/claude/.claude'), { recursive: true });
  writeFileSync(join(root, 'logins/claude/.claude/.credentials.json'), 'old');
  const home = prepareHome(root, 'claude');
  const file = join(home.path, '.claude/.credentials.json');
  writeFileSync(join(root, 'host-secret'), 'host');
  unlinkSync(file);
  symlinkSync(join(root, 'host-secret'), file);
  home.dispose();
  assert.equal(readFileSync(join(root, 'logins/claude/.claude/.credentials.json'), 'utf8'), 'old');
});

test('shouldKeepARefreshedOpencodeTokenAndNothingElseFromItsDatabase', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-'));
  const relative = '.local/share/opencode';
  mkdirSync(join(root, 'logins/opencode', relative), { recursive: true });
  const original = join(root, 'logins/opencode', relative, 'opencode.db');
  const db = new DatabaseSync(original);
  db.exec("create table credential (id text primary key, value text); insert into credential values ('a', 'old')");
  db.close();

  const home = prepareHome(root, 'opencode');
  const copy = new DatabaseSync(join(home.path, relative, 'opencode.db'));
  copy.exec("update credential set value = 'refreshed'; insert into credential values ('b', 'planted'); create table permission (x text)");
  copy.close();
  home.dispose();

  const after = new DatabaseSync(original);
  assert.deepEqual(after.prepare('select id, value from credential').all().map((r) => ({ ...r })), [{ id: 'a', value: 'refreshed' }]);
  assert.equal(after.prepare("select count(*) n from sqlite_master where name = 'permission'").get()!.n, 0);
  after.close();
});

test('shouldDenyEverythingOutsideTheWorkingFolderWhenOpencodeOnlyReads', () => {
  const argv = toolCommand('opencode', 'm', 'p', [], 'read');
  assert.deepEqual(argv.slice(0, 3), ['env', 'OPENCODE_CONFIG=/etc/dark-factory/opencode-read.json', 'opencode']);
  const rules = JSON.parse(readFileSync(new URL('../image/opencode-read.json', import.meta.url), 'utf8')).permission;
  for (const tool of ['external_directory', 'bash', 'edit', 'webfetch']) assert.equal(rules[tool], 'deny', tool);
  assert.equal(toolCommand('opencode', 'm', 'p', [], 'write')[0], 'opencode');
});

test('shouldDropQuotesAndSymbolsWhenBuildingThePopupScript', () => {
  const script = popupScript("Run 2026-12-01-ab'12 needs $(calc) `your` answer;\"");
  assert.ok(script.includes("'Run 2026-12-01-ab12 needs calc your answer'"), script);
  assert.equal(script.match(/calc/g)!.length, 1);
});

const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 10)); };

test('shouldRunOnStopFromTheDataHomeWhenARunStops', async () => {
  const home = mkdtempSync(join(tmpdir(), 'on-stop-'));
  writeFileSync(join(home, 'on-stop'), `#!/bin/sh\necho "$#" > '${home}/ran'\n`, { mode: 0o755 });
  onStop(home);
  await until(() => existsSync(join(home, 'ran')) && readFileSync(join(home, 'ran'), 'utf8') !== '');
  assert.equal(readFileSync(join(home, 'ran'), 'utf8'), '0\n'); // no arguments
});

test('shouldDoNothingWhenThereIsNoOnStop', () => {
  assert.doesNotThrow(() => onStop(mkdtempSync(join(tmpdir(), 'on-stop-'))));
});

test('shouldNotFailARunWhenOnStopCannotBeExecuted', async () => {
  const home = mkdtempSync(join(tmpdir(), 'on-stop-'));
  writeFileSync(join(home, 'on-stop'), '#!/bin/sh\n', { mode: 0o644 });
  onStop(home);
  await new Promise((r) => setTimeout(r, 100)); // an unhandled 'error' event would fail this test
});

test('shouldRemoveControlCharactersButKeepLinesWhenPrintingToTheTerminal', () => {
  assert.equal(printable('a\u001b[31m\r\n\tb\u009b'), 'a [31m \n\tb ');
});

test('shouldPrintAnErrorWithoutControlCharactersWhenACommandFails', () => {
  const r = spawnSync(process.execPath, [new URL('../src/cli.ts', import.meta.url).pathname, 'verdict', '\u001b[31mx', 'yes'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /bad run id:  \[31mx/);
});

test('shouldPinTheContainerToThatManyProcessorsWhenTheyAreLimited', () => {
  const base = { name: 'n', argv: ['x'], mounts: [], workdir: '/w', timeoutMs: 1 };
  assert.ok(dockerArgs({ ...base, cpus: 2 }).includes('--cpuset-cpus=0-1'));
  assert.ok(!dockerArgs(base).some((a) => a.startsWith('--cpu')));
});

test('shouldRemoveTheLoginCopyWhenTheFactoryIsTerminated', async () => {
  const { spawn } = await import('node:child_process');
  const { existsSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tools = new URL('../src/adapters/tools.ts', import.meta.url).href;
  const root = mkdtempSync(join(tmpdir(), 'df-term-'));
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `const { prepareHome } = await import(${JSON.stringify(tools)});
     console.log(prepareHome(${JSON.stringify(root)}, 'claude').path); setTimeout(() => {}, 60_000);`],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  const path = await new Promise<string>((resolve) => child.stdout.once('data', (d) => resolve(String(d).trim())));
  assert.equal(existsSync(path), true);
  const ended = new Promise((resolve) => child.once('exit', (_, signal) => resolve(signal)));
  child.kill('SIGTERM');
  assert.deepEqual([await ended, existsSync(path)], ['SIGTERM', false]);
});

test('shouldEndTheContainerBeforeKeepingItsLoginWhenTheFactoryIsTerminated', async () => {
  const { spawn } = await import('node:child_process');
  const { chmodSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'df-term-'));
  const bin = join(root, 'bin');
  mkdirSync(bin); mkdirSync(join(root, 'logins/claude/.claude'), { recursive: true });
  writeFileSync(join(root, 'logins/claude/.claude/.credentials.json'), 'old');
  // A container still writing its login: the file is only whole once the container is gone.
  writeFileSync(join(bin, 'docker'), `#!/usr/bin/env bash
if [ "$1" = ps ]; then for a in "$@"; do case "$a" in volume=*) echo "\${a#volume=}" > "${root}/home";; esac; done
  printf half > "$(cat "${root}/home")/.claude/.credentials.json"; echo c1
elif [ "$1" = rm ]; then printf whole > "$(cat "${root}/home")/.claude/.credentials.json"; fi
`);
  chmodSync(join(bin, 'docker'), 0o755);
  const tools = new URL('../src/adapters/tools.ts', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `const { prepareHome } = await import(${JSON.stringify(tools)});
     prepareHome(${JSON.stringify(root)}, 'claude'); console.log('up'); setTimeout(() => {}, 60_000);`],
    { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => child.stdout.once('data', resolve));
  const ended = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await ended;
  assert.equal(readFileSync(join(root, 'logins/claude/.claude/.credentials.json'), 'utf8'), 'whole');
});

test('shouldCapMemoryAndSwapTogetherWhenARequestAsksForIt', () => {
  const base = { name: 'n', argv: ['x'], mounts: [], workdir: '/w', timeoutMs: 1 };
  const args = dockerArgs({ ...base, memory: '6g' }).join(' ');
  assert.match(args, /--memory 6g --memory-swap 6g/);
  assert.doesNotMatch(dockerArgs(base).join(' '), /--memory/);
});

import { keyUse } from '../src/adapters/tools.ts';
import { loadKeys } from '../src/adapters/keys.ts';
import { chmodSync } from 'node:fs';

test('shouldNameTheKeysASetToolHasAndSayWhenItHasNone', () => {
  assert.deepEqual(keyUse('claude', { ANTHROPIC_API_KEY: 'k' }), { secretEnv: ['ANTHROPIC_API_KEY'] });
  assert.match(keyUse('claude', {}).missing!, /set ANTHROPIC_API_KEY/);
  assert.deepEqual(keyUse('opencode', { OPENAI_API_KEY: 'k', GEMINI_API_KEY: 'g', PATH: '/bin' }).secretEnv, ['OPENAI_API_KEY', 'GEMINI_API_KEY']);
  assert.match(keyUse('agy', { ANTHROPIC_API_KEY: 'k' }).missing!, /no API-key mode/);
});

test('shouldStartAKeyedToolFromAnEmptyHomeNotACopyOfItsLogin', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-key-'));
  mkdirSync(join(root, 'logins/claude'), { recursive: true });
  writeFileSync(join(root, 'logins/claude/token'), 'LOGIN-SECRET');
  const home = prepareHome(root, 'claude', 'key', { ANTHROPIC_API_KEY: 'k' });
  assert.deepEqual([home.secretEnv, existsSync(join(home.path, 'token'))], [['ANTHROPIC_API_KEY'], false]);
  home.dispose();
  assert.equal(existsSync(home.path), false);
  assert.equal(readFileSync(join(root, 'logins/claude/token'), 'utf8'), 'LOGIN-SECRET'); // the login is untouched
});

test('shouldNeverPutAKeysValueOnTheDockerCommandLine', () => {
  const args = dockerArgs({ name: 'n', argv: ['x'], mounts: [], workdir: '/w', timeoutMs: 1, secretEnv: ['ANTHROPIC_API_KEY'] });
  assert.deepEqual(args.slice(args.indexOf('ANTHROPIC_API_KEY') - 1, args.indexOf('ANTHROPIC_API_KEY') + 1), ['-e', 'ANTHROPIC_API_KEY']);
  assert.equal(args.some((a) => a.includes('=') && a.startsWith('ANTHROPIC')), false);
});

test('shouldLoadKeysFromAPrivateFileWithoutOverridingTheEnvironment', () => {
  const home = mkdtempSync(join(tmpdir(), 'df-keys-'));
  const file = join(home, 'keys.env');
  writeFileSync(file, '# mine\nANTHROPIC_API_KEY="from-file"\nexport OPENAI_API_KEY=o-file\nUNRELATED=x\n');
  chmodSync(file, 0o644);
  assert.throws(() => loadKeys(home, {}), /can be read by others/);
  chmodSync(file, 0o600);
  const env: NodeJS.ProcessEnv = { OPENAI_API_KEY: 'from-shell' };
  assert.deepEqual(loadKeys(home, env), ['ANTHROPIC_API_KEY']);
  assert.deepEqual([env.ANTHROPIC_API_KEY, env.OPENAI_API_KEY, env.UNRELATED], ['from-file', 'from-shell', undefined]);
  assert.deepEqual(loadKeys(mkdtempSync(join(tmpdir(), 'df-nokeys-')), {}), []);
});

test('shouldShipAKeyTemplateWhoseToolsAllTakeKeysAndWhoseAttackerIsNotTheBuildersVendor', () => {
  const t = JSON.parse(readFileSync(new URL('../settings/tools.keys.json', import.meta.url), 'utf8'));
  for (const role of Object.values<{ tool: string }[]>(t.roles)) for (const p of role) {
    assert.equal(t.auth[p.tool], 'key', p.tool);
    assert.notEqual(p.tool, 'agy');
  }
  const builders = new Set(t.roles.builder.map((p: { vendor: string }) => p.vendor));
  assert.ok(t.roles.attacker.every((p: { vendor: string }) => !builders.has(p.vendor)), 'the attacker must be allowed after any builder');
  assert.ok(t.egress.includes('api.anthropic.com'));
});

import { redact } from '../src/adapters/docker.ts';

test('shouldReplaceAKeysValueInOutputButLeaveShortOrUnnamedValuesAlone', () => {
  const env = { OPENAI_API_KEY: 'sk-abcdef123456', SHORT: 'abc', OTHER: 'unrelated-value' };
  assert.equal(redact('Incorrect API key provided: sk-abcdef123456.', ['OPENAI_API_KEY'], env), 'Incorrect API key provided: [OPENAI_API_KEY].');
  assert.equal(redact('abc unrelated-value', ['SHORT'], env), 'abc unrelated-value'); // too short to be worth hiding: it would mangle text
  assert.equal(redact('x', undefined, env), 'x');
});

test('shouldKeepAgysRefreshedTokenAndRecognizeItsLoginWhenItIsTheUnifiedFile', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-'));
  const rel = '.gemini/antigravity-cli/antigravity-oauth-token-unified';
  mkdirSync(join(root, 'logins/agy/.gemini/antigravity-cli'), { recursive: true });
  assert.match(unauthenticated(root, 'agy') ?? '', /not signed in/);
  writeFileSync(join(root, 'logins/agy', rel), 'old');
  assert.equal(unauthenticated(root, 'agy'), null);

  const home = prepareHome(root, 'agy');
  writeFileSync(join(home.path, rel), 'refreshed');
  home.dispose();
  assert.equal(readFileSync(join(root, 'logins/agy', rel), 'utf8'), 'refreshed');
});
