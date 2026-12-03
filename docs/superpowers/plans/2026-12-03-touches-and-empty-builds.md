# Touches and Empty Builds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop a build with no new commit from wasting a run, and have `factory record` show how often each run needed the user.

**Architecture:** The empty-build rules go in `build()` (recheck) and `step()` (keep the earlier report). Touches are a pure function over a run's `log.jsonl`; the store reads the run folders and the CLI prints a second table.

**Tech Stack:** TypeScript on Node 24, run directly; `node:test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-dark-factory-touches-and-empty-builds-design.md`

## Global Constraints

- No check is skipped or weakened: an old commit passes only if it passes the current approved tests.
- The line is exactly `the builder made no new commit`, and appears once in a note however many empty builds there are.
- A touch: approve (including one that finds `done.md` edited), answer, the user's own send back, fixing a test by hand, approving a test fix, shipping by hand or resuming a ship, a rollback the user starts, a logged hand edit, a `shipped-by-hand` marker file.
- Not a touch: verdicts, test faults the factory sends back to itself, its own suspicions and rollbacks.
- Tests are named `shouldXWhenY`. Run all with `npm test` (233 pass today).
- Work on branch `docs/roadmap` or one taken from it. Commit messages end with the session's attribution lines. Do not push.

## Review Focus

- A run folder with no `state.json` (`new` killed during the baseline): left out of the table, no crash.
- A half-written last line in `log.jsonl` (factory killed mid-append): ignored, the other lines count.
- No `runs/` folder yet: `factory record` still prints.
- The workspace commit cannot be read (empty answer) after "done" was redefined: a failed build, never a recheck.
- A rollback the user starts that fails (the branch moved): still a touch.

---

### Task 1: A build with no new commit

**Files:**
- Modify: `src/application/steps.ts` (`build`)
- Modify: `src/domain/run.ts` (`buildFailed` case in `step`)
- Test: `test/run.test.ts`, `test/flow.test.ts`

**Interfaces:**
- Consumes: `RunState.commit`, `.results`, `.builderVendor`, `.note`; events `built`, `buildFailed`.
- Produces: no new names. After `buildFailed`, `results` keeps its earlier value and `note` is the earlier note plus the report. `results.length === 0` with a `commit` therefore means "not checked against the current done".

- [ ] **Step 1: Write the failing domain test** in `test/run.test.ts`

```ts
test('shouldKeepTheEarlierFailureWhenABuildIsEmpty', () => {
  let s = verified(built(building()), 'fail');
  const empty = { type: 'buildFailed', report: 'the builder made no new commit' } as const;
  s = step(s, empty);
  assert.equal(s.note, 'the report\n\nthe builder made no new commit');
  assert.equal(s.results.length, 1);
  s = step(s, empty);
  assert.equal(s.escalation?.kind, 'builds');
  assert.equal(s.escalation!.question.split('the builder made no new commit').length, 2);
  assert.match(s.escalation!.question, /the report[\s\S]*criterion 1 fail/);
});
```

- [ ] **Step 2: Write the failing flow tests** in `test/flow.test.ts`

Add to `setup`'s options `commits?: number` (the fake builder commits only on its first N runs, still answering `{"status":"built"}`) and `noHead?: boolean` (the `-head` request answers `''`). Both are read from `over` at call time, so a test can change them mid-run.

```ts
const stuckAfterOneCommit = async () => {
  const over = { broken: true, commits: 1, noHead: false };
  const s = setup(over);
  const dir = await create(s);
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  return { over, s, dir };
};
const checks = (s: ReturnType<typeof setup>, dir: string) => s.logged(dir).filter((e) => e.kind === 'checks');

test('shouldNotRecheckAFailedCommitWhenTheBuilderAddsNothing', async () => {
  const { s, dir } = await stuckAfterOneCommit();
  assert.deepEqual([loadState(dir).phase, loadState(dir).builds], ['escalated', 3]);
  assert.equal(checks(s, dir).length, 1);
  const report = readFileSync(join(dir, 'report.txt'), 'utf8');
  assert.ok(loadState(dir).note!.startsWith(report));
  assert.match(loadState(dir).note!, /the builder made no new commit$/);
});

test('shouldCheckTheOldCommitWhenDoneWasRewrittenAndTheBuilderAddsNothing', async () => {
  const { over, s, dir } = await stuckAfterOneCommit();
  const { commit, builderVendor } = loadState(dir);
  over.broken = false;
  await answer(s.deps, dir, 'the test was wrong', { redefine: true });
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  const state = loadState(dir);
  assert.deepEqual([state.phase, state.commit, state.builderVendor, state.builds], ['preview', commit, builderVendor, 4]);
  assert.equal(checks(s, dir).length, 2);
});

test('shouldFailTheBuildWhenTheWorkspaceCommitCannotBeRead', async () => {
  const { over, s, dir } = await stuckAfterOneCommit();
  over.broken = false;
  over.noHead = true;
  await answer(s.deps, dir, 'the test was wrong', { redefine: true });
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(loadState(dir).phase, 'escalated');
  assert.equal(checks(s, dir).length, 1);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL in `shouldKeepTheEarlierFailureWhenABuildIsEmpty`, `shouldNotRecheck…` (note lacks the report) and `shouldCheckTheOldCommit…` (phase `escalated`).

- [ ] **Step 4: Implement**

In `step`, `buildFailed`: stop clearing `results`; pass `afterFailure` the earlier `note` joined to `event.report` with a blank line, or the note unchanged when it already contains the report.

In `build`: an unreadable commit (empty) is always `buildFailed`. A commit equal to `state.commit` with `state.results.length === 0` applies `{ type: 'built', commit, vendor: state.builderVendor! }`, so the judge still excludes the vendor that wrote it. Any other unmoved commit is `buildFailed` as today.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test`
Expected: 237 pass, 0 fail.

- [ ] **Step 6: Commit**

```bash
git add src/domain/run.ts src/application/steps.ts test/run.test.ts test/flow.test.ts
git commit -m "fix: a build with no new commit rechecks unchecked work and keeps the failure report"
```

---

### Task 2: Touches in `factory record`

**Files:**
- Create: `src/domain/touches.ts`, `test/touches.test.ts`
- Modify: `src/adapters/store.ts` (add `readRuns`), `src/application/steps.ts` (`rollbackRun`), `src/cli.ts` (`record` case), `README.md` (the `record` line under Use)
- Test: `test/touches.test.ts`, `test/store.test.ts`, `test/ship-flow.test.ts` or `test/flow.test.ts` (wherever `rollbackRun` is driven: `flow.test.ts`)

**Interfaces:**
- Produces:
  - `touches(entries: any[], handShipped: boolean): { total: number; afterApproval: number | null }` in `src/domain/touches.ts`. `afterApproval` counts touches after the first `approved` event; `null` if there is none.
  - `readRuns(root: string): RunFiles[]` in `src/adapters/store.ts`, `interface RunFiles { state: RunState; entries: any[]; handShipped: boolean }`, sorted by run id.
  - log entry `{ kind: 'rollback-asked' }`, written by `rollbackRun` after its precondition and before it touches the remote.

**How the log tells them apart** (entries are `{kind, ...}`; state events are `{kind:'event', event:{type, ...}}`):

| Entry | Touch |
|---|---|
| event `approved`, `answered`, `fixApproved`, `forceShip` | yes |
| event `redefine` | yes, unless it uses up an earlier `{kind:'rehearsal', sentBack:true}` (each pays for one factory send-back, old logs included) |
| event `suspect` without `results` | yes (`fix-test`); with `results` it is the factory's |
| `{kind:'manual'}` | yes |
| `{kind:'rollback-asked'}` | yes |
| event `rolledBack` whose `reason` contains `because you asked` | yes only if no unused `rollback-asked` precedes it (old runs) |
| `handShipped` | one more, counted after approval |
| anything else, including `{kind:'verdict'}` and `{kind:'suspect'}` | no |

- [ ] **Step 1: Write the failing tests** in `test/touches.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { touches } from '../src/domain/touches.ts';

const ev = (type: string, more: object = {}) => ({ kind: 'event', event: { type, ...more } });
const sentBack = { kind: 'rehearsal', sentBack: true };

test('shouldNotCountAFactorySendBackWhenTheUserSendsBackToo', () => {
  const log = [sentBack, ev('defined'), ev('redefine', { note: 'The user says: x\n\nYour tests were run' }),
    { kind: 'rehearsal', sentBack: false }, ev('defined'), ev('approved'), ev('redefine', { note: 'The user says: Done' })];
  assert.deepEqual(touches(log, false), { total: 2, afterApproval: 1 });
});

test('shouldCountEveryUserActionWhenARunIsHandled', () => {
  const log = [ev('answered'), ev('redefine', { note: 'The user edited /done/done.md.' }), ev('approved'),
    ev('suspect', { fault: 'x' }), ev('fixApproved'), ev('forceShip'), ev('forceShip'), { kind: 'manual' }];
  assert.deepEqual(touches(log, true), { total: 9, afterApproval: 6 });
});

test('shouldCountNothingWhenTheFactoryActsAlone', () => {
  const log = [ev('defined'), ev('suspect', { fault: 'x', results: [] }), { kind: 'suspect' }, { kind: 'verdict' },
    ev('rolledBack', { reason: 'Rolled back because the deploy or smoke test failed.' })];
  assert.deepEqual(touches(log, false), { total: 0, afterApproval: null });
});

test('shouldCountARollbackOnceWhenTheUserAsksForIt', () => {
  const done = ev('rolledBack', { reason: 'Rolled back because you asked. The old code is on the branch again.' });
  assert.equal(touches([{ kind: 'rollback-asked' }, done], false).total, 1);
  assert.equal(touches([done], false).total, 1);
});
```

In `test/store.test.ts` (import `readRuns`):

```ts
test('shouldListOnlyReadableRunsWhenFoldersAreIncomplete', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-runs-'));
  assert.deepEqual(readRuns(root), []);
  mkdirSync(join(root, 'runs/half'), { recursive: true });
  saveState(join(root, 'runs/whole'), newRun('whole', 'g', '/r', 'abc', { builds: 3, agentRuns: 12, hours: 4 }));
  writeFileSync(join(root, 'runs/whole/log.jsonl'), '{"kind":"manual"}\n{"kind":"ev');
  writeFileSync(join(root, 'runs/whole/shipped-by-hand'), 'abc');
  const [only, ...rest] = readRuns(root);
  assert.equal(rest.length, 0);
  assert.deepEqual([only!.state.id, only!.entries, only!.handShipped], ['whole', [{ kind: 'manual' }], true]);
});
```

In `test/flow.test.ts`:

```ts
test('shouldLogTheUsersRollbackWhenItFails', async () => {
  const s = setup({ confidence: 92 });
  const dir = await run(s);
  const remote = s.deps.remote;
  s.deps.remote = (d, state) => ({ ...remote(d, state), head: () => 'moved' });
  await rollbackRun(s.deps, dir);
  assert.equal(loadState(dir).phase, 'escalated');
  assert.equal(s.logged(dir).filter((e) => e.kind === 'rollback-asked').length, 1);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL, `touches.ts` and `readRuns` do not exist; no `rollback-asked` entry.

- [ ] **Step 3: Implement** `touches`, `readRuns` and the log line, per Interfaces and the table.

`readRuns` returns `[]` without a `runs/` folder, skips a folder whose `state.json` cannot be read, and drops log lines that are not JSON.

In `cli.ts`, `record` prints today's table, then `console.table` of one row per run with columns `run`, `phase`, `touches`, `after approval` (`-` when `null`), `active min` (`Math.round(activeMs / 60_000)`).

In `README.md`, change the `record` comment to `# confidence against what happened; touches and time per run`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test`
Expected: 243 pass, 0 fail.

- [ ] **Step 5: Check the baseline against the real runs**

Run: `src/cli.ts record`
Expected, touches / after approval:

| run | touches | after |
|---|---|---|
| 2026-11-30-4b7f1a | 3 | 2 |
| 2026-11-30-7e6f50 | 3 | 1 |
| 2026-11-30-a0ccae | 4 | 3 |
| 2026-12-01-03277d | 2 | 1 |
| 2026-12-01-1630d6 | 2 | 1 |
| 2026-12-01-a4d414 | 2 | 1 |
| 2026-12-02-3a8b01 | 4 | 3 |
| 2026-12-02-516df1 | 2 | 1 |

These were counted by hand from the logs. On a mismatch, read that run's log and report which is wrong; do not bend the rule to fit. Runs created since this plan add rows.

- [ ] **Step 6: Commit**

```bash
git add src/domain/touches.ts src/adapters/store.ts src/application/steps.ts src/cli.ts README.md test/touches.test.ts test/store.test.ts test/flow.test.ts
git commit -m "feat: factory record shows touches and active time per run"
```
