import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COMMANDS, OPTION_HELP, bashCompletion, detail, find, overview, suggest, usage } from '../src/application/help.ts';
import { OPTIONS } from '../src/cli-options.ts';

const cli = new URL('../src/cli.ts', import.meta.url).pathname;
const factory = (home: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, FACTORY_HOME: home, NO_COLOR: '1' } });

test('shouldDescribeEveryOptionTheCliParsesAndNoOther', () => {
  const documented = new Set(COMMANDS.flatMap((c) => c.options ?? []));
  const parsed = Object.keys(OPTIONS).filter((k) => k !== 'help' && k !== 'version');
  assert.deepEqual([...documented].sort(), parsed.sort());
  assert.deepEqual(Object.keys(OPTION_HELP).sort(), parsed.sort());
});

test('shouldListEveryCommandInTheOverviewWithoutColourWhenAskedNotTo', () => {
  const text = overview(false);
  for (const c of COMMANDS) assert.match(text, new RegExp(`\\n  ${c.name} +`));
  assert.doesNotMatch(text, /\x1b/);
  assert.match(overview(true), /\x1b\[1m/);
});

test('shouldShowUsageOptionsAndExampleWhenOneCommandIsAsked', () => {
  const text = detail('answer', false);
  assert.match(text, /Usage: factory answer <run> "<text>" \[--add-runs N\]/);
  assert.match(text, /--rule ID=pass\|fail +rule on a criterion/);
  assert.match(text, /Example:\n  factory answer r12/);
  assert.equal(usage('untry'), 'factory untry');
});

test('shouldSuggestTheCommandAMistypedWordMeant', () => {
  assert.equal(suggest('aprove'), 'approve');
  assert.equal(suggest('app'), 'approve');
  assert.equal(suggest('doctr'), 'doctor');
  assert.equal(suggest('zzzzzz'), undefined);
  assert.equal(find('approve')?.name, 'approve');
});

test('shouldAnswerHelpAndVersionWithoutTouchingTheDataHome', () => {
  const home = join(mkdtempSync(join(tmpdir(), 'df-help-')), 'absent');
  for (const args of [[], ['help'], ['--help'], ['-h']]) {
    const r = factory(home, ...args);
    assert.equal(r.status, 0, args.join(' '));
    assert.match(r.stdout, /Usage: factory <command>/);
  }
  assert.match(factory(home, 'new', '--help').stdout, /Usage: factory new <repo> "<goal>" \[--project <name>\]/);
  assert.match(factory(home, 'help', 'ship').stdout, /Usage: factory ship <run>/);
  assert.match(factory(home, '--version').stdout, /^factory /);
});

test('shouldExitTwoWithASuggestionWhenTheCommandIsUnknown', () => {
  const r = factory(join(tmpdir(), 'df-none'), 'aprove', 'r1');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command 'aprove': did you mean 'approve'\?/);
  assert.equal(r.stdout, '');
});

test('shouldShowTheCommandsOwnUsageWhenAnArgumentIsMissingOrAnOptionUnknown', () => {
  const home = mkdtempSync(join(tmpdir(), 'df-help-'));
  writeFileSync(join(home, 'settings.json'), '{}');
  const missing = factory(home, 'verdict');
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /wrong arguments\n\nUsage: factory verdict <run> yes\|no/);
  const unknown = factory(home, 'quota', '--nope');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Unknown option '--nope'/);
  assert.doesNotMatch(unknown.stderr, /place it at the end/);
});

test('shouldCompleteCommandsOptionsAndRunIdsInBash', () => {
  const home = mkdtempSync(join(tmpdir(), 'df-help-'));
  for (const id of ['r1', 'r2']) { mkdirSync(join(home, 'runs', id), { recursive: true }); writeFileSync(join(home, 'runs', id, 'state.json'), '{}'); }
  mkdirSync(join(home, 'runs', 'junk'), { recursive: true }); // not a run: no state.json
  const script = join(home, 'completion.bash');
  writeFileSync(script, bashCompletion());
  const complete = (...words: string[]) => spawnSync('bash', ['-c', `
    factory() { ${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} "$@"; }
    export FACTORY_HOME=${JSON.stringify(home)}
    source ${JSON.stringify(script)}
    COMP_WORDS=(factory ${words.map((w) => JSON.stringify(w)).join(' ')}); COMP_CWORD=$((\${#COMP_WORDS[@]} - 1)); _factory; echo "\${COMPREPLY[@]}"`], { encoding: 'utf8' }).stdout.trim();
  assert.equal(complete('app'), 'approve');
  assert.equal(complete('approve', ''), 'r1 r2');
  assert.equal(complete('approve', 'r1', '--r'), '--run');
  assert.equal(complete('verdict', 'r1', ''), 'yes no');
  assert.equal(complete('login', ''), 'claude agy opencode');
  assert.equal(complete('help', 'sh'), 'ship');
  assert.equal(complete('quota', '--'), '');
});
