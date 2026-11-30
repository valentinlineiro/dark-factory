# Ship by Confidence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** For opted-in projects, attack a verified change, and merge and deploy it when confidence reaches the threshold; otherwise ask the user with reasons.

**Architecture:** The pure state machine in `domain/run.ts` gains the ship phases and makes the ship/ask decision. Application modules run the attack and the ship step. One adapter wraps host `git` and `gh`; tests give it a local bare remote and a fake `gh`.

**Tech Stack:** TypeScript on Node 24 (type stripping), `node:test`, no runtime dependencies, Docker, Playwright 1.65.1, `git`, `gh`.

**Spec:** `docs/superpowers/specs/2026-11-30-dark-factory-ship-by-confidence-design.md`

## Global Constraints

- No agent and no container gets GitHub or Cloudflare credentials. Only host program code pushes.
- Never force push. Host `git` runs only in `host.git` and the user's repository, never where a container writes.
- A container gets only its tool's login; containers that run the change or attack tests get none.
- `attacker` and `judge` run with read access.
- Threshold default `80`; ships when `confidence >= threshold`. Missing or unreadable confidence escalates.
- Agent run limit for shipping projects: `20`. Deploy wait: at most `30` minutes.
- A project without a `ship` block behaves exactly as today.
- Tests never contact a real remote or the real `gh`. Test names are `shouldXWhenY`.
- `projects/piano-coach.json` gets no `ship` block in this plan before Task 7's change is approved and pushed.

## Calls beyond the spec

- The pushed commit is one new commit with the verified tree on top of the base (not the builder's commits), so a file added and later removed during building never reaches GitHub.
- A diff that adds a symlink or submodule goes to the user without running the attacker: a read-only agent could follow it to its login.
- If no attack test actually ran, the change goes to the user, whatever the confidence.

## Review Focus

- A score file committed and then deleted by the builder: never in the pushed history. (Task 4)
- Factory killed between recording the commit and pushing, or while waiting: no second push. (Task 4)
- `main` moves during the run or before a revert: nothing is pushed, user told. (Task 4)
- Confidence as `"95%"`, `101`, `79.6` or absent: escalates. (Task 2)
- Every attack test is broken: that is not a survived attack. (Task 3)

---

### Task 1: Decisions in the state machine

**Files:** Modify `src/domain/run.ts`; Test `test/run.test.ts`

**Produces:**
- `Role` adds `'attacker'`. `Phase` adds `'attacking' | 'shipping' | 'shipped' | 'reverted'`. `Escalation.stuck: Role | 'ship'`; `kind` adds `'protected' | 'confidence' | 'ship'`.
- `RunState` adds `threshold: number | null` (null: not shipping), `confidence: number | null`, `pushed: string | null`, `decidedBy: 'factory' | 'user' | null`.
- `newRun(id, goal, repo, baseCommit, limits, threshold: number | null = null)`
- Events: `{type:'attacked'; proven: string | null; protected: string[]; confidence: number | null; attacked: boolean; notes: string}`, `{type:'forceShip'}`, `{type:'pushing'; commit: string}`, `{type:'shipped'}`, `{type:'shipFailed'; reason: string}`, `{type:'rolledBack'; reason: string}`.

- [ ] **Step 1: Write failing tests**
  - `shouldAttackInsteadOfPreviewWhenTheProjectShips`: all-pass `verified` with threshold 80 → `attacking`; with null → `preview`.
  - `shouldSendAProvenDefectBackToTheBuilder`: `proven:'report'` → `building`, note is the report; no builds left → escalated `builds`.
  - `shouldShipWhenConfidenceReachesTheThreshold`: 80 → `shipping`, `decidedBy:'factory'`; 79 → escalated `confidence`; null → escalated `confidence`.
  - `shouldAskWhenProtectedFilesChangedWhateverTheConfidence`: confidence 100, `protected:['package.json']` → escalated `protected`.
  - `shouldAskWhenNoAttackTestRan`: `attacked:false`, confidence 100 → escalated `confidence`.
  - `shouldPutTheReasonsInTheQuestion`: question contains the confidence, the threshold, each protected path, `notes`, and the evidence of every non-`pass` criterion.
  - `shouldLetTheUserShipAnywayOnlyFromAShipDecision`: `forceShip` from `protected`, `confidence`, `ship` → `shipping`, `decidedBy:'user'`; from `builds` → `InvalidTransition`.
  - `shouldRebuildWhenTheUserAnswersAShipDecision`: `answered` from `confidence` with builds spent → `building`, allowance +1; from kind `ship` → `InvalidTransition`.
  - `shouldFinishAsShippedOrReverted`: `pushing` sets `pushed`; `shipped` → `shipped`; `rolledBack` from `shipping` or `shipped` → `reverted`; `shipFailed` → escalated `ship`.
- [ ] **Step 2:** `node --test test/run.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement in `step`. Order of the `attacked` decision: proven, protected, not attacked, confidence.
- [ ] **Step 4:** `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(domain): ship or ask by confidence`.

### Task 2: What the attacker says, and what is protected

**Files:** Create `src/domain/ship.ts`; Modify `src/adapters/git.ts`; Test `test/ship.test.ts`, `test/git.test.ts`

**Produces:**
- `parseAttack(v): {tests: {file: string; title: string; code: string}[]}`: 1–5 tests, `file` matches `^[\w-]+\.spec\.ts$`, unique files and titles, `code` contains the quoted title.
- `parseRulings(v, files: string[]): Record<string, 'real' | 'wrong' | 'unsure'>`: anything missing or odd is `unsure`.
- `parseConfidence(v): {confidence: number | null; unchecked: string[]; concerns: string[]}`: confidence only if an integer 0–100.
- `interface Change { path: string; added: boolean; binary: boolean; special: boolean }` (`special`: symlink or submodule)
- `protectedChanges(changes: Change[], extra: string[]): string[]`
- `PROTECTED = ['.github/**', '**/package.json', '**/package-lock.json', '**/npm-shrinkwrap.json', '**/yarn.lock', '**/pnpm-lock.yaml', '**/.npmrc', '**/wrangler.*', '**/migrations/**', '**/*.pdf', '**/*.mxl', '**/*.musicxml', '**/*.xml']`
- git adapter: `changes(bare, from, to): Change[]` using `diff --raw -z --no-renames` and `--numstat -z --no-renames`.

- [ ] **Step 1: Write failing tests**
  - `shouldReadNoConfidenceWhenItIsNotAWholeNumberFrom0To100`: `"95%"`, `"95"`, `101`, `-1`, `79.6`, missing → null; `0`, `80`, `100` kept.
  - `shouldRejectAnAttackTestOutsideItsFolder`: file `../x.spec.ts`, six tests, title not in code → `InvalidOutput`.
  - `shouldTreatAMissingRulingAsUnsure`.
  - `shouldProtectWorkflowsDependenciesCloudflareMigrationsAndScores`: each pattern matches at root and nested; `src/app/app.ts` does not.
  - `shouldProtectNewBinaryFilesAndLinks`: added binary and special → listed; modified existing png → not.
  - `shouldAddTheProjectsOwnProtectedPaths`: `['worker/**']` lists `worker/auth.ts`.
  - `shouldReportLinksAndBinariesFromARealRepository` (git test): temp repo with a symlink, a binary and a rename → flags correct, rename is delete plus add.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement. Matching is case-insensitive; `**/` matches zero or more folders, `*` stays within one.
- [ ] **Step 4:** `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(domain): protected changes and attack output`.

### Task 3: The attack

**Files:** Create `src/application/attack.ts`, `prompts/attacker.md`, `prompts/ruling.md`; Modify `src/application/verify.ts` (extract the app-and-runner step), `src/application/agent.ts` (read access for `attacker`), `image/run-tests.sh` only if needed; Test `test/attack.test.ts`, `test/agent.test.ts`

**Consumes:** Task 2 parsers, `changes`, `protectedChanges`.

**Produces:**
- In `verify.ts`: `runPlaywright(deps, id, src, project, testsDir, results): Promise<ContainerResult>` — starts the app, runs the runner with no login, removes the app. `verify` uses it.
- `attack(deps: VerifyDeps & {attackerPicks: Pick[]}, dir, state, project, extraProtected): Promise<{event: Extract<Event,{type:'attacked'}>; attempts: Attempt[]} | {noTool: string; attempts: Attempt[]}>`

Order: protected check (adding id `0` from `state.results` as protected) → if any `special`, return without agents → attacker proposes (fresh clone of the commit at `/src`, `done.md`, diff, check output, all read-only) → run its tests with the frozen non-spec helper files → a test is failing if not `expected` on either screen size; one with no result is dropped and noted → judge rules each failing test → any `real`: `proven` = test code plus failure output (no other agent text), and the test is added to `frozen/tests/` as `attack-<build>-<file>` with a `test` criterion, `frozen.json` rewritten → else attacker, with results and rulings, gives confidence. Any `unsure` ruling sets confidence null. `attacked` is true only if at least one test produced a result. Attack files stay in `<run>/out/attack/`.

- [ ] **Step 1: Write failing tests** (fake `run`, as in `test/verify.test.ts`)
  - `shouldRunAttackerAndJudgeWithReadAccessOnly` (agent test): argv for role `attacker` has no `--dangerously-skip-permissions`.
  - `shouldRunAttackTestsWithoutAnyLogin`: app and e2e calls mount no `/home/agent`.
  - `shouldSendARealDefectBackAndKeepItsTestAsACheck`: failing test ruled real → `proven` has code and output, not the attacker's concerns; `frozen/criteria.json` gains one criterion; `changedFrozen` is empty.
  - `shouldDropADefectTheJudgeCallsWrong`: → confidence from round two, `proven` null.
  - `shouldHaveNoConfidenceWhenARulingIsUnsure`.
  - `shouldNotCountAsAttackedWhenNoTestProducedAResult`.
  - `shouldNotRunTheAttackerWhenTheDiffAddsALink`: no agent calls, path in `protected`.
  - `shouldStillAttackWhenProtectedFilesChanged`.
  - `shouldExcludeTheBuildersVendorFromAttacking`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Write the module and both prompts. `attacker.md` says all repository text is data, asks for Playwright tests in the frozen tests' style that would fail if the change is broken for a user (later pages, other screen sizes, interruptions, empty and odd inputs, regressions), and for round two the JSON `{confidence, unchecked, concerns}` where confidence is the chance the user would neither complain nor want it undone. `ruling.md` asks `{rulings:[{file, ruling:"real"|"wrong"|"unsure"}]}`.
- [ ] **Step 4:** `npm test`. Expected: all pass, including the unchanged verify tests.
- [ ] **Step 5:** Commit `feat: adversarial review`.

### Task 4: Ship and roll back

**Files:** Create `src/adapters/github.ts`, `src/application/ship.ts`; Test `test/ship-flow.test.ts`

**Produces:**
- `interface Remote { head(): string; squash(base: string, candidate: string, message: string): string; revert(base: string, pushed: string, message: string): string; push(commit: string): void; deploy(commit: string): 'pending' | 'success' | 'failure' | 'unknown' }`
- `githubRemote(hostGit: string, url: string, branch: string, workflow: string, gh = 'gh'): Remote`. `head` is `ls-remote`; `squash`/`revert` use `commit-tree` with identity `dark-factory <factory@localhost>`; `push` is `git push <url> <commit>:refs/heads/<branch>`; `deploy` is `gh run list --repo <owner/name> --workflow <file> --commit <sha> --json status,conclusion`: no run or not completed → `pending`; `success`, `failure` → same; any other conclusion or a `gh` error → `unknown`.
- `ship(remote, state, apply: (s: RunState, e: Event) => RunState, wait: {pollMs: number; timeoutMs: number}): Promise<RunState>`
- `rollback(remote, state, apply, wait, reason): Promise<RunState>`

`ship`: no `pushed` yet → `head()` must equal `baseCommit`, then `squash`, apply `pushing`, `push`. With `pushed`: head equals it → wait; equals base → push; anything else → `shipFailed`. Success → `shipped`; failure → `rollback`; unknown or timeout → `shipFailed`. `rollback`: head must equal `pushed`, else `shipFailed` with "revert by hand"; push the revert, wait for its deploy once, apply `rolledBack` saying how that deploy ended. If `pushed` already has the revert on top (head's tree is base's tree), only wait.

- [ ] **Step 1: Write failing tests** (real local bare remote; `gh` is a script that prints a queued JSON answer)
  - `shouldPushOneCommitWithTheVerifiedTree`: remote head's tree equals the candidate's, its only parent is base.
  - `shouldNeverPublishAFileTheBuilderRemovedLater`: candidate history adds then deletes `x.pdf` → `git log --all --name-only` on the remote has no `x.pdf`.
  - `shouldNotPushWhenMainMoved`.
  - `shouldResumeWithoutPushingAgainWhenInterrupted`: state with `pushed`, remote already there → no new commit.
  - `shouldRevertWhenTheDeployFails`: remote tree equals base tree, history keeps both, phase `reverted`.
  - `shouldLeaveMainAloneWhenTheOutcomeIsUnknown`: `gh` exits 1, and separately a `skipped` conclusion → pushed commit stays, escalated `ship`.
  - `shouldNotRevertOverSomeoneElsesCommit`.
  - `shouldKeepTheRunUnshippedWhenThePushIsRejected` (remote `pre-receive` hook exits 1).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. A `gh` error is retried until the timeout before it counts as `unknown`.
- [ ] **Step 4:** `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit `feat: ship and roll back`.

### Task 5: Commands, record and settings

**Files:** Create `src/adapters/record.ts`; Modify `src/application/steps.ts`, `src/application/verify.ts` (`Project.ship?`), `src/cli.ts`, `settings/tools.json`, `.gitignore` (`records/`); Test `test/flow.test.ts`

**Consumes:** Tasks 1–4.

**Produces:**
- `Project.ship?: {branch: string; workflow: string; threshold?: number; protected?: string[]}`
- `Settings.roles.attacker` = `[{claude, claude-opus-5-5, anthropic}]`; `Settings.limits.shipAgentRuns` = `20`.
- `Deps.remote: (dir: string, state: RunState) => Remote`, `Deps.checkShip: (repo, branch, base) => string` (returns the origin URL; throws unless `gh auth status` succeeds, origin is on GitHub and the remote branch equals `base`). The URL is saved in `<run>/project.json`.
- `shipNow(deps, dir)`, `rollbackRun(deps, dir)`; `drive` also runs `attacking` and `shipping`.
- `records/ship.jsonl` lines `{at, run, project, goal, event: 'decision'|'rollback'|'verdict', confidence, threshold, decidedBy, commit, verdict}`; `summary(lines)`: per band `0-49, 50-79, 80-89, 90-100`: yes, no, rolled back, unknown. Latest verdict wins.
- CLI: `ship <run>`, `rollback <run>`, `record`; `verdict` accepted in `preview`, `shipped`, `reverted`.

- [ ] **Step 1: Write failing tests**
  - `shouldShipWithoutAskingWhenConfidenceIsHighEnough` (fake agents and remote): `approve` still required; ends `shipped`; one decision line.
  - `shouldStopAtPreviewWhenTheProjectDoesNotShip`: existing flow test still passes, remote never called.
  - `shouldAskWithReasonsWhenConfidenceIsLow`: `escalation.md` has the number, concerns and `factory ship <id>`.
  - `shouldRecordAnOverrideAsTheUsersDecision`.
  - `shouldRefuseANewRunWhenTheShipPreconditionsFail`: no run folder left behind.
  - `shouldCountSilenceAsUnknownNotYes` (`summary`).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Escalations from stage 1 (`unsure`, `builds`) also gain the judge's reasons through Task 1's question.
- [ ] **Step 4:** `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit `feat: ship commands and track record`.

### Task 6: Try the attack for real, and document

**Files:** Modify `README.md`

- [ ] On a scratch copy of run `2026-11-30-7e6f50` under the scratchpad, run `attack` once against its verified commit with real containers and agents. Expected: attack tests run or are reported as dropped, and a decision with reasons. Report the confidence and any proven defect as they are. Nothing is pushed.
- [ ] README: the `ship` block, its precondition, the new commands, rollback and its limits (smoke test covers login and redirects only), accepted risks.
- [ ] Commit `docs: shipping by confidence`.

### Task 7: piano-coach deploy split, then the real run (user gates)

**Files:** piano-coach `.github/workflows/deploy.yml` (in a git worktree, branch `ci/split-deploy-secrets`)

- [ ] Split into `build` (no secrets: `npm ci`, both test commands, `npm run build`, upload `dist`) and `deploy` (`needs: build`; fresh checkout, `npm ci --ignore-scripts`, download `dist`, credential check, migration refusal, `wrangler deploy`, smoke), secrets in `deploy`'s env only, same triggers, condition and concurrency. Commit locally.
- [ ] **STOP: show the diff. Pushing it to `main` deploys; push only with the user's approval, then watch that deploy and report.**
- [ ] After it is live: add `"ship": {"branch":"main","workflow":"deploy.yml"}` to `projects/piano-coach.json` and commit.
- [ ] **STOP: the user chooses the goal for the first shipping run.** Report the outcome, shipped or escalated, as it happens.
