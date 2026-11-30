import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand, prepareHome, type ToolName } from '../src/adapters/tools.ts';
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
