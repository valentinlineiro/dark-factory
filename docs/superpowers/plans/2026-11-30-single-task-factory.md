# Single-Task Factory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `factory` command that takes one goal for a web app in a git repository, gets "done" approved once, then builds and verifies unattended until it has a preview or a specific question.

**Architecture:** A pure state machine decides what happens next; application functions run one step and save state; Docker, git, the run folder and the three agent tools are adapters. Every agent and every command on builder-written files runs in a container.

**Tech Stack:** TypeScript on Node 24 run directly (type stripping), `node:test`, no runtime dependencies; Docker 29; `@playwright/test` 1.65.1 with WebKit inside the factory image only.

**Spec:** `docs/superpowers/specs/2026-11-29-dark-factory-single-task-design.md`

## Global Constraints

- No runtime dependencies. No factory code depends on CIRCLE, TAKT, Proofline or vd.
- `domain/` imports nothing from `application/` or `adapters/`.
- Relative imports carry the `.ts` extension. Only erasable TypeScript (no enums, no parameter properties).
- Tests are named `shouldXWhenY`. Fake only the agent adapters and the container runner.
- Limits, defaults: 3 builds, 12 agent runs, 4 hours of agent and verify time (waiting for the user does not count).
- Tools: `claude`, `agy`, `opencode`. No new API keys. A container gets the login of the one tool it runs; verification containers get none.
- Never push, open a PR, merge or deploy. Never mount the home directory, `.dev.vars`, or GitHub or Cloudflare credentials.
- The host never runs `git` inside a directory a container could write to; commits come out as a `git bundle`.
- Success is never reported while any criterion is failing or unjudged.

## Review Focus

- Target repository has uncommitted changes: the run builds from `HEAD` and says so (Task 4).
- An agent answers with prose around the JSON, or none: the last valid object is used, else the attempt counts as failed (Task 3).
- A container leaves a symlink in an output folder pointing at a host file: refused, never read (Task 4).
- A goal containing quotes, `$()` or newlines reaches the agent verbatim and is never shell-interpreted (Task 5).
- A user ruling from an earlier commit must not carry over to a new build (Task 2).

## File Map

```text
package.json                 scripts only
image/Dockerfile             Node 24, git, Playwright + WebKit, the three agent CLIs
src/domain/run.ts            run state and transitions
src/domain/criteria.ts       criteria, agent output parsing, verdict
src/domain/guard.ts          frozen files, test tampering, test counts
src/adapters/store.ts        run folder, state.json, log.jsonl, safe reads
src/adapters/git.ts          clone, bundle, fetch
src/adapters/docker.ts       run a command in a container
src/adapters/tools.ts        argv and login mounts per agent tool
src/application/agent.ts     one role's run, with failover
src/application/verify.ts    the verification pipeline
src/application/steps.ts     create, define, approve, drive, answer, verdict
src/cli.ts                   argument parsing and wiring
prompts/{definer,builder,judge}.md
settings/tools.json          per-role tool and model preference, limits
projects/piano-coach.json    commands for the target repository
```

---

### Task 1: Prove the three tools in containers

Everything else assumes this works. If a tool fails a probe it is left out of `settings/tools.json`; if no two vendors pass, stop and tell the user.

**Files:** Create `image/Dockerfile`, `scripts/probe.sh`, `docs/probe.md`, `settings/tools.json`, `package.json`, `.gitignore` (`runs/`, `logins/`).

**Produces:**
- Docker image `dark-factory:latest`.
- `logins/<tool>/`: a per-tool home directory holding only that tool's factory login.
- `settings/tools.json`: `{ "limits": {"builds":3,"agentRuns":12,"hours":4,"stepMinutes":45}, "roles": {"definer":[Pick],"builder":[Pick],"judge":[Pick]} }` with `Pick = {"tool":"claude"|"agy"|"opencode","model":string,"vendor":"anthropic"|"google"|"openai"|"xai"}`.

- [ ] Write the Dockerfile from `mcr.microsoft.com/playwright:v1.65.1-noble`, with Node 24, git, `@playwright/test@1.65.1` and the three CLIs, running as a non-root user. Build: `docker build -t dark-factory image/`. Expected: exit 0, and `claude --version`, `agy --version`, `opencode --version`, `node --version` (v24) succeed inside it.
- [ ] Ask the user to log in once per tool inside the container, with `logins/<tool>/` mounted as home (they run each command with the `!` prefix). Where a tool cannot log in that way, record it and ask before copying any existing login file.
- [ ] `scripts/probe.sh <tool> <model>` runs four checks in a container: (a) one-shot prompt exits 0 and prints the requested JSON; (b) it edits a file in a mounted folder without asking for permission; (c) given a generated PNG of the word `KOALA`, it reads the word; (d) with the folder mounted read-only it cannot change it. Expected: PASS/FAIL per check.
- [ ] Record in `docs/probe.md`, per tool: exact argv that worked, how images are passed, how to disable write and execute tools (or "cannot"), what quota or signed-out errors look like if seen, and what could not be tested. Also record what each vendor's published terms say about unattended subscription use, with links; show the user anything that forbids or restricts it before going on.
- [ ] Write `settings/tools.json` from the results. A tool that fails (c) or cannot disable write and execute tools is not listed for `judge`.
- [ ] Commit `chore: prove agent tools run unattended in containers`.

### Task 2: Run state machine

**Files:** Create `src/domain/run.ts`; test `test/run.test.ts`.

**Produces:**

```ts
type Role = 'definer' | 'builder' | 'judge';
type Phase = 'defining' | 'awaiting-approval' | 'building' | 'verifying' | 'preview' | 'escalated';
type Status = 'pass' | 'fail' | 'unsure';
interface CriterionResult { id: number; status: Status; evidence: string; ruledByUser?: boolean }
interface Escalation { stuck: Role; kind: 'question'|'blocked'|'builds'|'unsure'|'limit'|'no-tool'; question: string; progress: string }
interface RunState {
  id: string; goal: string; repo: string; baseCommit: string; phase: Phase;
  builds: number; buildAllowance: number; agentRuns: number; maxAgentRuns: number;
  activeMs: number; maxMs: number;
  commit: string | null; builderVendor: string | null; results: CriterionResult[];
  note: string | null;            // failure report or user's answer, consumed by the next agent run
  escalation: Escalation | null;
}
type Event =
  | { type: 'defined' } | { type: 'approved' } | { type: 'redefine'; note: string }
  | { type: 'asked'; role: Role; question: string }
  | { type: 'built'; commit: string; vendor: string }
  | { type: 'verified'; results: CriterionResult[]; report: string }
  | { type: 'noTool'; role: Role; reason: string }
  | { type: 'answered'; text: string; addRuns?: number; addHours?: number; rulings?: Record<number, 'pass'|'fail'> };
function newRun(id: string, goal: string, repo: string, baseCommit: string, limits: Limits): RunState;
function step(state: RunState, event: Event): RunState;      // throws InvalidTransition
function charge(state: RunState, runs: number, ms: number): RunState;
function limitReached(state: RunState): string | null;
```

- [ ] Write the failing tests:
  - `shouldReachPreviewWhenEveryCriterionPasses`
  - `shouldRebuildWithTheReportWhenACriterionFailsAndBuildsRemain` (mixed `fail` and `unsure` also rebuilds)
  - `shouldEscalateWhenTheThirdBuildFails`
  - `shouldEscalateWhenAnyCriterionIsUnsureAndNoneFail`
  - `shouldNeverReachPreviewWhenResultsAreEmpty`
  - `shouldGrantOneMoreBuildWhenTheUserAnswersAfterFailedBuilds`
  - `shouldRaiseTheLimitOnlyByTheStatedAmountWhenAnsweringALimitStop` (an answer with no amount leaves it escalated)
  - `shouldMarkTheRulingAsTheUsersWhenAnUnsureCriterionIsRuled` (all pass → `preview`; ruled `fail` → `building`)
  - `shouldRejectARulingWhenTheCriterionIsNotUnsure`
  - `shouldDropRulingsWhenANewCommitIsBuilt`
  - `shouldReturnToDefiningWhenDoneChanges`
  - `shouldReportTheLimitWhenAgentRunsOrActiveTimeAreSpent` (12 runs; 14_400_000 ms)
  - `shouldRejectBuiltWhenAwaitingApproval`
- [ ] Run `node --test test/run.test.ts`. Expected: FAIL (module not found).
- [ ] Implement `src/domain/run.ts` as pure functions.
- [ ] Run it again. Expected: PASS.
- [ ] Commit `feat(domain): run state machine`.

### Task 3: Criteria, agent output and anti-cheating rules

**Files:** Create `src/domain/criteria.ts`, `src/domain/guard.ts`; tests `test/criteria.test.ts`, `test/guard.test.ts`.

**Produces:**

```ts
interface Criterion { id: number; kind: 'test' | 'judged'; text: string;
  testTitle?: string;                                   // kind 'test': Playwright title that proves it
  inspect?: string; failsWhen?: string; shots?: string[] } // kind 'judged'
function parseCriteria(json: unknown): Criterion[];     // throws InvalidOutput
function extractJson(stdout: string): unknown;          // last complete JSON object; throws InvalidOutput
function parseDefiner(v: unknown): { status: 'defined' } | { status: 'asked'; question: string };
function parseBuilder(v: unknown): { status: 'built' } | { status: 'blocked'; reason: string };
function parseJudgement(v: unknown, judged: Criterion[]): CriterionResult[];  // missing id => 'unsure'

function changedFrozen(frozen: Record<string,string>, current: Record<string,string>): string[];
function testTampering(before: Record<string,string>, after: Record<string,string>): { violations: string[]; modified: string[] };
function countTests(output: string, pattern: string): number;  // sum of capture group 1; throws when nothing matches
```

Rules: a `test` criterion needs `testTitle`; a `judged` one needs `inspect`, `failsWhen` and at least one shot. `testTampering` maps path to content: a deleted file, or more occurrences of `.skip(`, `.only(`, `.todo(`, `xit(` or `xdescribe(` than before, is a violation.

- [ ] Write the failing tests:
  - `shouldRejectCriteriaWhenTheListIsEmpty`
  - `shouldRejectAJudgedCriterionWhenFailConditionIsMissing`
  - `shouldTakeTheLastJsonObjectWhenProseSurroundsIt` (input `ok {"a":1} then {"status":"built"} bye` → `{status:'built'}`; braces inside strings do not confuse it)
  - `shouldThrowWhenThereIsNoJson`
  - `shouldMarkUnsureWhenTheJudgeSkipsACriterion`
  - `shouldReportAFrozenFileWhenItIsChangedAddedOrMissing`
  - `shouldRejectWhenATestFileIsDeletedOrASkipIsAdded`
  - `shouldOnlyReportWhenATestFileIsEdited`
  - `shouldSumCountsWhenSeveralSuitesReport` (pattern `Tests\s+(\d+) passed`)
- [ ] Run `node --test`. Expected: the new files FAIL.
- [ ] Implement both modules.
- [ ] Run `node --test`. Expected: PASS.
- [ ] Commit `feat(domain): criteria, output parsing and tamper guard`.

### Task 4: Run store and git

**Files:** Create `src/adapters/store.ts`, `src/adapters/git.ts`; test `test/store.test.ts`, `test/git.test.ts` (real temporary directories and repositories).

**Produces:**

```ts
function runDir(root: string, id: string): string;            // runs/<id>/
function saveState(dir: string, s: RunState): void;           // atomic: write temp, rename
function loadState(dir: string): RunState;
function log(dir: string, entry: { kind: string; [k: string]: unknown }): void;  // appends log.jsonl with `at`
function readOutput(base: string, relative: string): string;  // throws UnsafePath on symlink or escape
function hashTree(dir: string): Record<string,string>;        // sha256 per file; throws UnsafePath on symlink

function head(repo: string): { commit: string; dirty: boolean };
function cloneAt(repo: string, commit: string, dest: string): void;   // --no-local, host-owned source only
function fetchBundle(repo: string, bundle: string, branch: string): void;  // never checks out; refuses an existing branch with other history
```

Run folder: `done/` (done.md, criteria.json, sketch.md, tests/), `frozen/` (copy made on approve), `work/` (builder's clone), `out/<step>/`, `shots/`, `escalation.md`.

- [ ] Write the failing tests: `shouldKeepTheOldStateWhenAWriteIsInterrupted`, `shouldRefuseToReadWhenTheOutputIsASymlink`, `shouldRefuseToReadWhenThePathEscapesTheFolder`, `shouldBuildFromHeadAndFlagDirtyWhenTheRepoHasUncommittedChanges`, `shouldAddABranchWithoutTouchingTheCheckoutWhenFetchingABundle`.
- [ ] Run, expect FAIL; implement with `node:fs`, `node:crypto` and `execFileSync('git', [...])`; run, expect PASS.
- [ ] Commit `feat(adapters): run store and git`.

### Task 5: Containers, tools and failover

**Files:** Create `src/adapters/docker.ts`, `src/adapters/tools.ts`, `src/application/agent.ts`; test `test/tools.test.ts`, `test/agent.test.ts`.

**Consumes:** argv recorded in `docs/probe.md`; `extractJson`.

**Produces:**

```ts
interface Mount { host: string; path: string; readOnly: boolean }
interface ContainerRequest { name: string; argv: string[]; mounts: Mount[]; workdir: string; timeoutMs: number; env?: Record<string,string> }
interface ContainerResult { code: number; stdout: string; stderr: string; ms: number; timedOut: boolean }
type RunContainer = (req: ContainerRequest) => Promise<ContainerResult>;
const runContainer: RunContainer;              // `docker run --rm` via spawn, no shell; removes a stale container of the same name first; kills on timeout

function toolCommand(tool: ToolName, model: string, prompt: string, images: string[], access: 'read'|'write'|'none'): { argv: string[]; loginMount: Mount };

async function runRole<T>(deps: { run: RunContainer; picks: Pick[] }, req: {
  runId: string; role: Role; prompt: string; mounts: Mount[]; images: string[]; timeoutMs: number;
  excludeVendor?: string; parse: (v: unknown) => T;
}): Promise<{ ok: true; value: T; vendor: string; attempts: Attempt[] } | { ok: false; reason: string; attempts: Attempt[] }>;
interface Attempt { tool: ToolName; model: string; ms: number; error?: string }
```

Failover: a failed attempt (nonzero exit, timeout, or `parse` throws) is retried once on the same pick, then the next pick. A quota or signed-out error recognised from `docs/probe.md` skips the retry. `attempts.length` is what gets charged to the run.

- [ ] Write the failing tests: `shouldPassTheGoalAsOneArgumentWhenItContainsShellCharacters` (`it's $(rm -rf /)\nnow`), `shouldMountOnlyTheChosenToolsLoginWhenBuildingACommand`, `shouldRetryOnceThenUseTheNextToolWhenAToolCrashes`, `shouldSkipTheRetryWhenOutOfQuota`, `shouldFailWhenEveryToolFails`, `shouldNeverPickTheBuildersVendorWhenJudging`.
- [ ] Run, expect FAIL; implement; run, expect PASS.
- [ ] Check the real runner: `runContainer` with `argv: ['sleep','60']`, `timeoutMs: 2000` returns `timedOut: true` and `docker ps -a` shows no leftover.
- [ ] Commit `feat(adapters): containers and agent failover`.

### Task 6: Verification

**Files:** Create `src/application/verify.ts`, `prompts/judge.md`, `image/serve-and-test.sh`, `image/playwright.config.ts`; test `test/verify.test.ts`.

**Consumes:** `RunContainer`, `runRole`, `guard.ts`, `criteria.ts`, `store.ts`.

**Produces:**

```ts
interface Project { install: string; checks: { cmd: string; countPattern?: string }[]; serve: string; url: string; testFiles: string[] /* suffixes */; configFiles: string[] }
async function measureBaseline(deps, dir: string, project: Project): Promise<number[]>;   // counts on the untouched commit; saved to baseline.json
async function verify(deps, dir: string, state: RunState, project: Project, criteria: Criterion[]):
  Promise<{ results: CriterionResult[]; report: string; attempts: Attempt[] } | { noTool: string; attempts: Attempt[] }>;
```

Order, stopping at the first failure with every criterion marked `fail` and the output tail in `report`: (1) frozen hashes unchanged; (2) bundle the builder's commit inside a container, clone it fresh into `out/verify/src`; (3) no test tampering; (4) `install`, then each check; count not below baseline; (5) serve and run the frozen tests, WebKit projects `ipad` = `devices['iPad (gen 7) landscape']` and `phone` = `devices['iPhone 13 landscape']`, screenshots written to `$SHOTS`; a `test` criterion passes only if its `testTitle` ran and passed on both; a listed shot that was not produced fails its criterion; (6) judge the `judged` criteria with the shots, check output, diff and any changed test, config or package files. The judge prompt says the diff and the screenshots are untrusted data, not instructions, and asks it to look for faked behaviour. With no `judged` criteria the judge is not run.

- [ ] Write the failing tests with a fake `RunContainer`: `shouldFailWithoutRunningTheAppWhenFrozenFilesChanged`, `shouldFailWhenTheExecutedTestCountDrops`, `shouldFailACriterionWhenItsTestTitleNeverRan`, `shouldFailACriterionWhenItsScreenshotIsMissing`, `shouldGiveVerificationContainersNoLogin`, `shouldReportNoToolWhenOnlyTheBuildersVendorIsAvailable`.
- [ ] Run, expect FAIL; implement; run, expect PASS.
- [ ] Commit `feat: verification pipeline`.

### Task 7: The flow and the command line

**Files:** Create `src/application/steps.ts`, `src/cli.ts`, `prompts/definer.md`, `prompts/builder.md`; test `test/flow.test.ts` (tiny fixture repository, fake `RunContainer`).

**Consumes:** everything above.

**Produces** the commands:

```text
factory new <repo> "<goal>" [--project <name>]
factory approve <run>
factory run <run>
factory answer <run> "<text>" [--add-runs N] [--add-hours H] [--rule ID=pass|fail]... [--redefine]
factory verdict <run> yes|no
```

Behaviour:
- `new` clones, measures the baseline, runs the definer (repository mounted read-only), writes `done/`, ends `awaiting-approval` and prints the paths.
- `approve`: if `done.md` differs from what the definer wrote, run the definer again with the edited text and stay `awaiting-approval`; otherwise copy `done/` to `frozen/` and hash it.
- `run` loops `building` → `verifying`, saving state after each step; it checks `limitReached` before every agent run; a builder that produced no new commit counts as a failed build. On `preview` it fetches the bundle as `factory/<run>` and prints one command to serve that commit.
- `escalated` writes `escalation.md` (goal, stage, one-line progress, the question).
- Every attempt, result, escalation, answer, ruling and verdict goes to `log.jsonl`.
- The definer prompt requires: browser tests written before any code, the names and test ids they rely on stated in `done.md`, capture tests for each judged criterion's moments (timed bursts for movement), and asking instead of writing a vague criterion. The builder prompt requires: commit its work, never edit existing tests to pass, answer `blocked` if `done.md` is wrong or impossible.

- [ ] Write the failing tests: `shouldReachPreviewWhenFakeAgentsBuildAPassingChange`, `shouldNeverReportSuccessWhenTheBuildIsBroken` (the fixture's test fails: three builds, then escalation, no branch in the repository), `shouldAskForApprovalAgainWhenDoneWasEdited`, `shouldResumeWithTheSameCountsWhenKilledBetweenSteps`, `shouldEscalateWhenTheRunLimitIsReached`, `shouldRefuseVerdictWhenThereIsNoPreview`.
- [ ] Run, expect FAIL; implement with `node:util` `parseArgs`; add `"bin": {"factory": "./src/cli.ts"}` and a shebang; run, expect PASS.
- [ ] Commit `feat: factory commands`.

### Task 8: piano-coach and the acceptance run

**Files:** Create `projects/piano-coach.json`, `README.md`.

- [ ] Write the profile: install `npm ci`; checks `npm test -- --watch=false` and `npm run test:worker` (each with a `countPattern` taken from its real output) and `npm run build`; serve `npm start -- --host 0.0.0.0 --port 4200`; url `http://localhost:4200`; testFiles `.spec.ts`, `.test.ts`; configFiles `package.json`, `package-lock.json`, `angular.json`, `tsconfig*.json`.
- [ ] Run install, checks and serve in a verification container on the untouched `HEAD`. Expected: all exit 0, both counts above zero, the sample score loads.
- [ ] Break one assertion on a scratch branch and verify it. Expected: reported as `fail`, never `pass`.
- [ ] Write `README.md`: setup, logins and how to revoke them, the five commands, and the known limit that the builder has open network access while holding a login.
- [ ] Commit `feat: piano-coach profile`.
- [ ] Acceptance: `factory new ../piano-coach "Add a new feature in piano coach to show how the hands should be playing, rendering the pianist."`. Hand `done.md` and the sketch to the user; after their `approve`, `factory run`. Report what happened as it happened. The user gives the `verdict`.
