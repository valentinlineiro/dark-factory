# Dark factory: faulty tests and retries

## Why
In the black-keys run all three builds failed the same chord test, and a locked test then proved to be
mistimed. We edited locked tests by hand twice. In the wide-range run an agent's answer was rejected,
the retry sent the same prompt, it made the same mistake, and the run stopped to ask the user.

## Goals
- A test at fault is noticed before more builds are spent on it.
- A locked test can be fixed without hand-editing, and only with the user's approval.
- A retry after a rejected answer knows what was wrong.

## Non-goals
Changing done.md or its criteria after approval (that stays `answer --redefine`). The advisor agent.
Component trees. A stage that fixes tests on its own.

## Constraints
All earlier ones hold: judge read-only and never the builder's vendor; no login in test containers; the
host never runs git where a container wrote; links never reach a reviewing model; a judge's words never
go to the builder; success is never reported with a failing or unjudged criterion.

## Approaches to fixing a locked test
- **A (picked by the user): the factory proposes, the user approves.** The definer drafts the change,
  the program limits what it can touch, the user approves, the existing build is rechecked.
- B: the user edits the file and a command relocks it. Least code; the user does the editing.
- C: the factory applies it when the judge agrees. No stop, but it could make its own exam easier.

## 1. Suspecting a test
- When a test with the same title fails in two checked builds in a row, the judge is asked before
  anything else happens, including when no builds are left. This covers tests no criterion names.
  A check that failed before the tests ran (install, project checks, app start) does not count.
- The judge sees done.md, the locked tests, the test output, the screenshots and the diff, and answers
  per test: `test`, `build` or `unsure`, with why.
- `build` or `unsure`: the run goes on as today. `test`: the factory drafts a fix (below).
- A test is judged once per locked version. A fix makes a new version.
- If no agent run or time is left, or the judge's answer is unusable, the run goes on as today.

## 2. Fixing a locked test
- The definer gets the locked definition, the judge's reason and the test output, and writes new tests.
- The program refuses the proposal unless:
  - only files under `tests/` changed (done.md, sketch.md and criteria.json are identical)
  - every criterion's test title still exists
  - no attack test changed (added after review: it records a defect already ruled real, and is not
    suspected automatically either)
  - the locked tests themselves ran on today's code
  - no test that fails on today's code passes on it with the proposal (both sets are run on today's code)
- The run then waits. The user sees the reason, the diff of the tests (also saved as
  `runs/<id>/test-fix.diff`) and what is next:
  - `factory approve <run>`: lock the new tests and recheck the **same build**, without building.
  - `factory answer <run> "…"`: drop the proposal and build again against the old tests.
- A refused proposal also stops the run, with the reason; `answer` builds again.
- (My call) `factory fix-test <run> "<what is wrong>"` starts the same drafting by hand, for faults the
  trigger cannot see, such as a screenshot of the wrong moment (the second hand edit was one). Allowed
  while the run is waiting on the user and nothing has been pushed.

## 3. Retrying with the reason
When an answer is rejected, the second try of the same tool gets the original prompt plus why the first
answer was rejected. Applies to every role. Nothing changes for timeouts and tool errors.

## Limits, stated plainly
- A test can be wrongly blamed; the user can reject the proposal. In the drawn-hands run one test failed
  twice and then passed on the third build, so the judge would have been asked there.
- A test that already passes on today's code has no "still fails" guard; only the user's reading of the
  diff protects it.
- The "still fails" guard shows a test is not empty, not that it is as strict as before.
- A test that fails differently each build still counts as the same failure.
- Costs: one judge run when a failure repeats; for a fix, one definer run and two test runs.

## Left to the builder
Names of states, events and files not given here; prompt wording.
