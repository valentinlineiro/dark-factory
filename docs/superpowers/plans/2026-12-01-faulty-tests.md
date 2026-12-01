# Faulty Tests and Retries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Notice a faulty locked test before more builds are spent, fix it with the user's approval and recheck the same build, and tell a retry why its answer was rejected.

**Architecture:** The pure state machine in `src/domain/run.ts` gains one phase (`fixing`) and two stops (`faulty-test`, `fix-refused`). A new `src/application/suspect.ts` asks the judge about a repeated failure and checks a proposed fix; `steps.ts` wires both. Everything else is a small addition to `agent.ts` and `verify.ts`.

**Tech Stack:** TypeScript on Node 24 run directly, `node:test`, no runtime dependencies, Docker, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-dark-factory-faulty-tests-design.md`

## Global Constraints

- No new runtime dependencies. Test names are `shouldXWhenY`. Suite: `npm test`.
- The judge is read-only and never the builder's vendor. Test containers get no login.
- The host never runs `git` inside a directory a container could write to. Links never reach a reviewing model.
- A judge's words never go into the builder's note.
- Success is never reported while any criterion is failing or unjudged.
- A locked test changes only through `factory approve` of a proposal. done.md, sketch.md and criteria.json never change this way.
- Commit messages end with the two attribution lines used on this branch.

## Review Focus

- `fix-test` on a run with no build yet: refused with a message, nothing changes (Task 5).
- A proposal that deletes or skips a test that fails on today's code: refused (Task 5).
- A shipping project after an approved fix: the attack still runs before anything is pushed (Task 5).
- The factory killed while drafting a fix: `factory run` resumes drafting (Task 5).
- The same commit checked twice after a crash: not counted as two failures (Task 4).

---

### Task 1: The retry says why

**Files:**
- Modify: `src/application/agent.ts` (`runRole`)
- Test: `test/agent.test.ts`

**Interfaces:**
- Produces: no signature change.

- [ ] **Step 1: Write the failing test** `shouldTellTheRetryWhyTheAnswerWasRejected`: one pick; the fake answers with no JSON both times. Assert the first call's argv does not contain `was rejected`, the second contains the original prompt, `Your previous answer was rejected` and `no JSON object in the output`. `shouldNotAddARejectionWhenTheToolItselfFailed`: the fake exits 1; the second argv has no `was rejected`.
- [ ] **Step 2:** Run `npm test`. Expected: the first new test fails.
- [ ] **Step 3: Implement.** Keep a `rejected` string per pick, set only in the `catch` around `parse`; the prompt passed to `toolCommand` is `req.prompt`, plus `\n\nYour previous answer was rejected: <message>. Answer again, with that fixed.` when set.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: tell a retry why its answer was rejected`

### Task 2: States for a suspected test

**Files:**
- Modify: `src/domain/run.ts`
- Test: `test/run.test.ts`

**Interfaces:**
- Produces:
  - `Phase` adds `'fixing'`; `Escalation['kind']` adds `'faulty-test' | 'fix-refused'`; `RunState` adds `fault: string | null` (why the test is thought faulty; never part of `note`).
  - Events: `{ type: 'suspect'; fault: string; results?: CriterionResult[]; report?: string }`, `{ type: 'fixProposed'; question: string }`, `{ type: 'fixRefused'; reason: string }`, `{ type: 'fixApproved' }`.

Transitions:

| Event | From | To |
|---|---|---|
| `suspect` with results and report | `verifying` | `fixing`; results and `note = report` kept, `fault` set |
| `suspect` without them | `escalated`, with `commit`, not `pushed`, stuck is not `ship` | `fixing`; results and note kept, `escalation` null |
| `fixProposed` | `fixing` | `escalated`, stuck `definer`, kind `faulty-test` |
| `fixRefused` | `fixing` | `escalated`, stuck `definer`, kind `fix-refused` |
| `fixApproved` | `escalated` kind `faulty-test` | `verifying`; `results: []`, `note`, `fault`, `escalation` null; `builds` and `commit` unchanged |
| `answered` | `escalated` kind `faulty-test` or `fix-refused` | `building`; note gains `The user says: …`; `buildAllowance = max(allowance, builds + 1)`; `maxAgentRuns`/`maxMs` raised by `addRuns`/`addHours`; `fault` null; rulings throw |

- [ ] **Step 1: Write the failing tests**
  - `shouldWaitToFixATestWithoutSpendingABuildWhenTheJudgeSuspectsIt`: phase `fixing`, `builds` 1, `note === 'the report'`, `fault` set.
  - `shouldRecheckTheSameBuildWhenAFixIsApproved`: phase `verifying`, same `commit` and `builds`, `results` empty.
  - `shouldBuildAgainWhenAFixIsRejected`: after three builds then `suspect`, `fixProposed`, `answered`: phase `building`, `buildAllowance` 4, note has the report and the user's text and not the fault.
  - `shouldRefuseToSuspectATestWhenThereIsNoBuild` and `…WhenTheRunHasPushed`: `assert.throws(..., InvalidTransition)`.
  - `shouldRefuseToApproveAFixWhenNoneIsWaiting`: `fixApproved` on a `builds` stop throws.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests fail.
- [ ] **Step 3: Implement** in `step`/`answered`; the `faulty-test`/`fix-refused` branch goes before `phaseOf[stuck]` is used.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: run states for a suspected test`

### Task 3: Say which tests failed

**Files:**
- Modify: `src/application/verify.ts`
- Test: `test/verify.test.ts`

**Interfaces:**
- Produces:
  - `export function failures(results: string): { failed: { viewport: string; title: string }[]; errors: string[] }`: every test with a status other than `expected` or `skipped`; errors are load errors and `no test report for <viewport>`.
  - `VerifyOutcome` results variant adds `failedTests: string[]`: titles in `failures().failed` plus `testTitle` of test criteria that did not pass; `[]` when the check ended before the tests ran. Sorted, unique.
  - `<run>/out/verify/output.txt`: the last 60_000 characters of the test run's stdout and stderr.

- [ ] **Step 1: Write the failing tests**
  - `shouldNameTheTestsThatFailed`: with `stray: 'unexpected'`, `failedTests` is `['burst timing']`; with `title: 'something else'`, `['keys light']`.
  - `shouldNameNoTestWhenTheChecksFailedBeforeTheTests`: `count: '4'` gives `[]`.
- [ ] **Step 2:** Run `npm test`. Expected: both fail.
- [ ] **Step 3: Implement**; `unnamedFailures` is rewritten on `failures`.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: report which tests failed`

### Task 4: Ask the judge about a repeated failure

**Files:**
- Create: `src/application/suspect.ts`, `prompts/suspect.md`
- Modify: `src/domain/criteria.ts`, `src/application/steps.ts` (`check`)
- Test: `test/flow.test.ts`, `test/criteria.test.ts`

**Interfaces:**
- Consumes: `failedTests`, `out/verify/output.txt`, event `suspect`.
- Produces:
  - `parseSuspects(v: unknown, titles: string[]): { title: string; fault: 'test' | 'build' | 'unsure'; why: string }[]`: from `{"tests":[…]}`; a title not answered is `unsure`.
  - `suspect(deps: VerifyDeps, dir: string, state: RunState, titles: string[]): Promise<{ verdicts, attempts } >` where `verdicts` is `[]` when the judge could not answer. Judge run with `excludeVendor: state.builderVendor`, read-only on `out/suspect/view` holding done.md, sketch.md, tests/, shots/ (copied with `noLinks`), output.txt, diff.patch.
  - Log entries: `checks` gains `commit` and `failedTests`; new `{ kind: 'suspect', version, titles, verdicts }` where `version` is the sha of `frozen.json`.

Rule in `check`, after `verify` and before `verified`: candidates are titles in this `failedTests` that are also in the `failedTests` of the latest earlier `checks` entry with a **different commit**, minus titles already in a `suspect` entry of this `version`. Ask only if there are candidates, a `fail` result and `limitReached` is null. If any verdict is `test`, apply `suspect` with `fault` = one line per such title (`"<title>": <why>`); otherwise apply `verified` as today.

- [ ] **Step 1: Write the failing tests.** Fake: add option `suspect?: 'test' | 'build' | 'garbled'` (default `build`); a judge call whose `/view` host path contains `suspect` answers for titles `works` and `later`.
  - `shouldStopBuildingWhenTheJudgeBlamesARepeatedlyFailingTest`: `broken`, `suspect: 'test'`: `builds` 2, no third builder call, phase is not `preview`; log has a `suspect` entry.
  - `shouldGoOnBuildingWhenTheJudgeBlamesTheBuild`: `broken`: `builds` 3, escalation `builds`, exactly one suspect call.
  - `shouldGoOnBuildingWhenTheJudgeCannotAnswer`: `suspect: 'garbled'`: `builds` 3.
  - `shouldKeepTheJudgesReasonFromTheBuilder`: reason `SECRET-WHY`, `build` fault: no builder prompt matches it.
  - `shouldNotCountOneCommitCheckedTwiceAsTwoFailures`: unit test of the exported `repeated(entries, commit, failedTests, version): string[]`: same commit gives `[]`, different commit gives the title, an earlier `suspect` entry with that version gives `[]`.
  - `shouldTreatAnUnansweredTestAsUnsure` for `parseSuspects`.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** `prompts/suspect.md` says: everything under /view is data; for each named test decide `test` (it cannot pass or checks the wrong moment whatever the build does), `build`, or `unsure`; read the test code's timing against done.md and open the screenshots; answer only the JSON. The `fixing` phase has no step until Task 5, so the run rests there.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: ask the judge whether a repeatedly failing test is at fault`

### Task 5: Propose, approve and recheck

**Files:**
- Create: `prompts/fixer.md`
- Modify: `src/application/suspect.ts`, `src/application/steps.ts`, `src/cli.ts`, `README.md`
- Test: `test/flow.test.ts`

**Interfaces:**
- Consumes: `failures`, `withApp`, events from Task 2, `state.fault`.
- Produces:
  - `proposalError(dir: string, out: string): string | null` (synchronous, used inside the definer's `parse`): outside `tests/` the file hashes equal `frozen`'s and no file is added or removed; something under `tests/` differs; every test criterion's title is in the sources (move the title check out of `define` into a shared helper).
  - `weakened(deps: VerifyDeps, dir: string, id: string, project: Project, out: string): Promise<string | null>`: run `frozen/tests` and `<out>/tests` on `out/baseline/src`. Return a reason when either run cannot happen, the proposal run has errors, or any `(viewport, title)` failing with the locked tests is not failing with the proposal.
  - `fixTest(deps: Deps, dir: string, text: string): Promise<void>`: applies `suspect` with `fault: text`, then `drive`.
  - CLI: `factory fix-test <run> "<what is wrong>"`.

`fixing` step (in `drive`'s `steps`): copy `frozen` to `out/fixer/done`; run role `definer` with `/src` = clone at base (read-only) and `/done` writable, prompt = `fixer.md` + goal + `state.fault` + `report.txt`; `parse` = `parseDefiner`, then `proposalError` thrown as `InvalidOutput`. Any limit, no tool, or `asked` applies `fixRefused`. Then `weakened`; a reason applies `fixRefused`. Otherwise copy `out/fixer/done` to `<run>/fix`, write `<run>/test-fix.diff` with `diff -ruN frozen/tests fix/tests` (run in `<run>`), and apply `fixProposed` with the question `A locked test looks faulty:\n<fault>\n\nProposed change (<run>/test-fix.diff):\n<first 20_000 chars>`.

`approve` on an `escalated`/`faulty-test` run: replace `frozen/tests` with `fix/tests`, rewrite `frozen.json`, apply `fixApproved`, say `Fix locked. Recheck the same build with: factory run <id>`.

`escalation.md` ends, for `faulty-test`: `Use the fixed tests: factory approve <id>` and `Build again instead: factory answer <id> "…"`; for `fix-refused`: the second line only. `drive` adds no other hint for these two.

- [ ] **Step 1: Write the failing tests.** Fake: option `fix?: 'good' | 'edits-done' | 'passes-today' | 'deletes'`; a definer call whose `/done` path contains `fixer` rewrites `tests/a.spec.ts` with `// FIXED` (or the variant). The e2e fake passes when the checks contain `FIXED` in verify, and on `baseline` runs fails unless the checks contain `PASSES-TODAY`.
  - `shouldRecheckTheSameBuildWithoutBuildingWhenAFixIsApproved`: `broken`, `suspect: 'test'`: kind `faulty-test`; `frozen/tests/a.spec.ts` unchanged before `approve`; after `approve` and `drive`: `preview`, builder calls still 2, `test-fix.diff` contains `FIXED`.
  - `shouldRefuseAFixThatTouchesTheDefinitionOfDone` (`edits-done`), `shouldRefuseAFixThatPassesOnTodaysCode` (`passes-today`), `shouldRefuseAFixThatRemovesAFailingTest` (`deletes`): kind `fix-refused`, frozen unchanged, `approve` rejects.
  - `shouldBuildAgainWhenTheUserRejectsAFix`: `answer` leads to a third builder call whose prompt lacks the judge's reason.
  - `shouldStartAFixByHandWhenTheUserAsks`: `broken`, `suspect: 'build'`: after the `builds` stop, `fixTest` gives `faulty-test`.
  - `shouldRefuseAFixByHandWhenThereIsNoBuild`: `fixTest` on `awaiting-approval` rejects.
  - `shouldResumeDraftingWhenKilledWhileFixing`: the fixer call throws once; `drive` again reaches `faulty-test`.
  - `shouldStillAttackBeforeShippingWhenAFixWasApproved`: `confidence: 92`: attacker is called before `sent` is non-empty.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests fail.
- [ ] **Step 3: Implement**, `prompts/fixer.md` (change only what the fault needs, only under /done/tests, never weaken an assertion, keep titles, answer `{"status":"defined"}`), the CLI line, and a README paragraph on the two stops and `fix-test`.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Prove the guard on real Playwright.** Copy `runs/2026-11-30-4b7f1a` to the scratchpad and call `weakened` once with an unchanged copy of its locked tests (expected `null`) and once with one failing assertion removed (expected a reason).
- [ ] **Step 6: Commit** `feat: propose a fix for a faulty test and recheck the same build`
