# Stop a Run, Builder Cap, Screen Checks Side by Side Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user end a run for good, cap a hung builder at 20 minutes, optionally run the iPad and phone tests at once, and mention send-back at approval.

**Architecture:** The cap is a per-role timeout plus a "do not retry after a timeout" flag in `runRole`. Side by side is a project setting passed as an environment variable to `image/run-tests.sh`. Stop is a new domain event and phase; ending the process lives in the lock adapter, and the page's button runs the same CLI command.

**Tech Stack:** TypeScript on Node 24, run directly; `node:test`; Angular UI in `ui/` (`npm --prefix ui test`). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-dark-factory-stop-cap-and-side-by-side-design.md`

## Global Constraints

- Builder limit 20 minutes (`limits.builderMinutes`); absent, `stepMinutes` applies. Other roles keep `stepMinutes` (45).
- No retries added and no test skipped.
- Side by side is off by default; `true` only in `projects/expense-tracker.json`.
- Stop is refused, ending nothing, while shipping or once pushed, and on preview, shipped, reverted or stopped runs.
- Only a factory process is ever ended.
- Tests are named `shouldXWhenY`; `npm test` is green at the end of each task.
- Commit messages end with the session's attribution lines.

## Review Focus

- A lock left by a dead factory whose process number now belongs to something else, including `factory ui`: nothing is ended and the run can still be stopped (Task 3).
- A stop pressed on the page while the page's own command is running: allowed, and the killed command is not shown as a failure (Task 3).
- `factory run` on a stopped run: says it was stopped, never offers approval (Task 3).
- A process that ignores the polite signal: ended anyway (Task 3).
- One screen's tests crashing while running side by side: the other's report and output survive (Task 2).

---

### Task 1: Builder cap and approval message

**Files:**
- Modify: `src/application/agent.ts` (`RoleRequest`, `runRole`), `src/application/steps.ts` (`Settings`, `agent`, `work`), `settings/tools.json`, `README.md`
- Test: `test/agent.test.ts`, `test/flow.test.ts` (setup option `builderMinutes`, added to `settings.limits`)

**Interfaces:**
- Produces: `RoleRequest.nextOnTimeout?: boolean`; `Settings.limits.builderMinutes?: number`.

- [ ] **Step 1: Write the failing tests**

```typescript
// agent.test.ts
test('shouldGoToTheNextToolWhenATimedOutToolIsNotToBeRetried', async () => {
  const f = fake({ timedOut: true });
  const r = await runRole({ ...f, picks: [claude, opencode] }, { ...request, nextOnTimeout: true });
  assert.ok(r.ok);
  assert.deepEqual(r.attempts.map((a) => [a.tool, a.error]), [['claude', 'timed out'], ['opencode', undefined]]);
});

// flow.test.ts
test('shouldGiveOnlyTheBuilderTheShorterLimitWhenOneIsSet', async () => {
  const { s } = await builtThrough({ builderMinutes: 0.5 });
  const limit = (role: string) => s.calls.find((c) => c.name.endsWith(`-${role}`))!.timeoutMs;
  assert.deepEqual([limit('builder'), limit('definer')], [30_000, 60_000]);
});

test('shouldGiveTheBuilderTheStepLimitWhenItHasNone', async () => {
  const { s } = await builtThrough({});
  assert.equal(s.calls.find((c) => c.name.endsWith('-builder'))!.timeoutMs, 60_000);
});

test('shouldSayHowToSendDoneBackWhenAskingForApproval', async () => {
  const s = setup();
  const dir = await create(s);
  assert.match(s.said.at(-1)!, new RegExp(`factory answer ${loadState(dir).id} "…"`));
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npm test`
Expected: FAIL in the first, second and fourth; the third passes already.

- [ ] **Step 3: Implement**

- `runRole`: after recording the error, `break` out of the retry loop when `result.timedOut && req.nextOnTimeout`.
- `agent()` in steps: for the builder, `timeoutMs` is `builderMinutes ?? stepMinutes` minutes and `nextOnTimeout: true`.
- `settings/tools.json`: `"builderMinutes": 20` in `limits`.
- `work()`: the approval message gains a line `Or send it back: factory answer <id> "…"`.
- README: one sentence on the builder limit next to the run limits or "Use".

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit** — `feat: cap a builder at 20 minutes; say how to send done back`

---

### Task 2: Screen checks side by side

**Files:**
- Modify: `image/run-tests.sh`, `src/application/verify.ts` (`Project`, `withApp`), `projects/expense-tracker.json`, `README.md`
- Test: `test/verify.test.ts`, create `test/run-tests.test.ts`

**Interfaces:**
- Produces: `Project.sideBySide?: boolean`; the test container gets `SIDE_BY_SIDE=1` when set.

- [ ] **Step 1: Write the failing tests**

In `test/run-tests.test.ts`, run the real script on the host: copy its text, replace `/tmp/e2e`, `/checks`, `/factory` and `/results` (in that order) with temp folders, and put a fake `playwright` first on `PATH`. Use `BASE_URL=data:text/plain,ok`. The fake reads `--project=`, touches `started-<project>` in a shared folder, waits up to 3 s for the other's mark, prints `<project> first`, sleeps 0.2 s, prints `<project> <overlapped|alone>`, and writes `$PLAYWRIGHT_JSON_OUTPUT_NAME`; with `CRASH=<project>` that project exits 1 without a report.

```typescript
test('shouldRunBothScreensAtOnceWhenAskedTo', () => {
  const r = runScript({ SIDE_BY_SIDE: '1' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /ipad first\nipad overlapped\nphone first\nphone overlapped/);
  assert.deepEqual(r.reports, ['report-ipad.json', 'report-phone.json']);
});

test('shouldRunOneScreenAfterTheOtherWhenNotAsked', () => {
  const r = runScript({});
  assert.match(r.stdout, /ipad alone[\s\S]*phone overlapped/);
});

test('shouldKeepTheOtherScreensReportAndOutputWhenOneCrashes', () => {
  const r = runScript({ SIDE_BY_SIDE: '1', CRASH: 'ipad' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /phone overlapped/);
  assert.deepEqual(r.reports, ['report-phone.json']);
});
```

(In the second test the phone sees the iPad's earlier mark, so it prints `overlapped`; the iPad printing `alone` is what shows the order.)

In `test/verify.test.ts`, using its existing setup:

```typescript
test('shouldAskForBothScreensAtOnceOnlyWhenTheProjectSaysSo', async () => {
  // run verify once with the project as is and once with { ...project, sideBySide: true }
  // the request whose name ends in '-e2e' has env.SIDE_BY_SIDE undefined, then '1'
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npm test`
Expected: FAIL: the side-by-side cases print `ipad alone`, and `SIDE_BY_SIDE` is undefined.

- [ ] **Step 3: Implement**

- `run-tests.sh`: move one project's run into a function. With `${SIDE_BY_SIDE:-}` non-empty, start both in the background, each writing stdout and stderr to its own file, `wait`, then print the files in the order ipad, phone. Otherwise the loop as today.
- `withApp`: add `SIDE_BY_SIDE: '1'` to the runner's `env` when `project.sideBySide`.
- `projects/expense-tracker.json`: `"sideBySide": true`. README: one sentence where `projects/<name>.json` is described.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS, 0 failures.

- [ ] **Step 5: Compare in a real container**

With a script in the scratchpad: copy `runs/2026-12-03-6ecf11/out/verify/src` there, then call `withApp` with the real `runContainer` and `removeContainer`, that run's `frozen/tests` and `project.json`, once without and once with `sideBySide`, each into its own empty results folder. Print duration, exit code and `failures(results)`.
Expected: both exit 0 with `failed: []` and `errors: []`, both reports and the same screenshot names in each; report both durations, whichever is faster.

- [ ] **Step 6: Commit** — `feat: a project can run the iPad and phone tests side by side`

---

### Task 3: Stop a run

**Files:**
- Modify: `src/domain/run.ts`, `src/domain/touches.ts`, `src/adapters/lock.ts`, `src/adapters/docker.ts`, `src/application/steps.ts`, `src/application/inbox.ts`, `src/application/sheet.ts`, `src/application/sheet-types.ts`, `src/cli.ts`, `src/web/actions.ts`, `src/web/server.ts`, `ui/src/app/{sheet-view.ts,sheet-view.html,words.ts,testing.ts}`, `README.md`
- Test: `test/run.test.ts`, `test/touches.test.ts`, `test/lock.test.ts`, `test/flow.test.ts`, `test/inbox.test.ts`, `test/sheet.test.ts`, `test/web.test.ts`, `ui/src/app/app.spec.ts`

**Interfaces:**
- Produces:
  - `Phase` gains `'stopped'`; `Event` gains `{ type: 'stop' }`.
  - `endHolder(dir: string, cli: string, graceMs = 5000): Promise<void>` in `lock.ts`.
  - `roleContainers(id: string): string[]` in `docker.ts`: `df-<id>-` + `definer`, `builder`, `judge`, `attacker`, `head`, `verify`, `app`, `e2e`.
  - `stopRun(deps: Deps, dir: string, cli = <the factory's src/cli.ts>): Promise<void>` in `steps.ts`.
  - `Sheet.stoppable: boolean`.

- [ ] **Step 1: Write the failing domain, adapter and flow tests**

- `run.test.ts`: `shouldStopWhenTheRunIsUnfinished` (each of defining, awaiting-approval, building, verifying, fixing, attacking, escalated gives phase `stopped`, escalation null); `shouldRefuseToStopWhenShippingPushedOrFinished` (shipping, an escalation with `stuck: 'ship'`, any state with `pushed`, preview, shipped, reverted, stopped: throws `InvalidTransition`; the shipping and pushed messages match `/factory (ship|rollback)/`); `shouldRefuseEveryOtherEventWhenStopped` (approved, redefine, answered, built, forceShip, suspect, rolledBack).
- `touches.test.ts`: `shouldCountAStopAsATouch`.
- `lock.test.ts`, with a temp script that stays alive standing in as `cli`, spawned as `node <script> run x` with its pid written to `lock`:
  - `shouldEndTheHolderWhenItIsTheFactory`: process gone, lock file gone.
  - `shouldEndTheHolderWhenItIgnoresTheFirstSignal`: script traps `SIGTERM`; with `graceMs` 200 it is still gone.
  - `shouldLeaveAProcessAloneWhenItIsNotTheFactory`: for another script, and for the cli script spawned as `ui`: still alive, lock file removed.
- `flow.test.ts`:
  - `shouldMarkTheRunStoppedAndRemoveItsContainersWhenStopped`: record `deps.remove`; after `stopRun` the phase is `stopped`, every `roleContainers(id)` name was removed, `escalation.md` is gone.
  - `shouldEndNothingWhenAStopIsRefused`: state saved with `phase: 'shipping'`, a live stand-in holding the lock: `stopRun` rejects, the process is alive, nothing was removed.
  - `shouldEndARunThatHasNoStateYetWhenStopped`: a run folder with only a lock held by a stand-in: ended, no `state.json` appears.
  - `shouldSayTheRunWasStoppedWhenAskedToRunIt`: after `stopRun`, `drive` says `/was stopped/` and nothing says `factory approve`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npm test`
Expected: FAIL, `stop` unknown and `endHolder` / `stopRun` not exported.

- [ ] **Step 3: Implement domain, adapters and application**

- `step` case `'stop'`: if `state.pushed`, phase `shipping` or `escalation.stuck === 'ship'`, throw `InvalidTransition('this run is shipping: use `factory ship` to finish it, or `factory rollback` after a push')`; else `require` the seven unfinished phases; return phase `stopped`, `escalation: null`.
- `touches`: add `'stop'` to `USER_EVENTS`.
- `endHolder`: with `holder(dir)` live, it is the factory when `/proc/<pid>/cmdline` has an argument that, resolved against `/proc/<pid>/cwd` and `realpath`ed, equals `realpath(cli)`, and the next argument is one of `new approve run answer fix-test ship rollback verdict`. Then `SIGTERM`, poll up to `graceMs`, `SIGKILL`, poll until gone. In every case remove the lock file afterwards. No live holder: return.
- `stopRun`: load the state if `state.json` exists and call `step(state, { type: 'stop' })` only to refuse early; `endHolder`; `deps.remove` each of `roleContainers`; if there is a state, `takeLock`, reload, `apply` the `stop`, release. Say `Stopped. The folder stays; this run cannot be resumed.`
- `work()`: phase `stopped` says `Run <id> was stopped; nothing can change it.` and returns before the approval message.
- CLI: `factory stop <run>` in `USAGE`; it is not in `holds`. A run id with no folder is an error.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS, 0 failures.

- [ ] **Step 5: Write the failing page tests**

- `inbox.test.ts`: `shouldWaitForNothingWhenStopped` (`needOf` is null).
- `sheet.test.ts`: `shouldSayWhetherARunCanBeStopped` (true for building; false when pushed, preview, stopped) and `shouldNotShowAKilledCommandAsAFailureWhenStopped` (phase stopped, `action.json` `{"action":"answer","code":1}` gives `failed: null`; `{"action":"stop","code":1}` gives `'stop'`).
- `web.test.ts`: `shouldStopABusyRunWhileItsOwnCommandRuns` (start `ship` on an escalated run, `takeLock` it, post `stop` with an old version: 202, started `['stop', '--', 'r1']`; a second `stop` before the first ends: 409) and `shouldRefuseToStopWhenTheRunCannotBeStopped` (pushed: 409, nothing started).
- `app.spec.ts`: `shouldStopOnlyAfterConfirmingWhenTheRunCanBeStopped` (a sheet with `stoppable: true` offers `Stop`; pressing it sends nothing until `Yes, stop`; a refresh with a new version keeps the confirmation) and `testing.ts` gives `stoppable: false` by default, so the existing action lists stay as they are.

Run: `npm test; npm --prefix ui test`
Expected: FAIL in the new tests.

- [ ] **Step 6: Implement the page**

- `needOf`: `case 'stopped': return null`.
- `sheet`: `stoppable` is true when `step(state, { type: 'stop' })` does not throw; `failed` ignores a non-`stop` action on a stopped run.
- `decide`: `stop: 'any'` in `ACTIONS`; it skips the busy and version checks and is refused with 409 unless `stoppable`; `argvFor` gives `['stop', '--', id]`.
- `server`: `stop` uses its own key in `starting`, so it is not blocked by the run's running command.
- UI: a quiet `Stop` button when `s.stoppable`; confirmation `Stop this run of <project> for good: it cannot be resumed.` with `Yes, stop`; a stop confirmation is withdrawn only when the run is no longer stoppable. `heading` says `This run was stopped` for phase `stopped`.
- README: `factory stop <run>` under "Use", and Stop in "The page".

- [ ] **Step 7: Run both test suites and build the page**

Run: `npm test && npm --prefix ui test && npm --prefix ui run build`
Expected: PASS, 0 failures, build succeeds.

- [ ] **Step 8: Commit** — `feat: stop a run for good`
