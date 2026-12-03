# Step 1a: count touches, and handle a build with no new commit

Date: 2026-12-03. Status: approved by the user 2026-12-03.
Part of step 1 in `2026-12-03-dark-factory-roadmap-design.md`. Order of step 1: 1a (this), 1b one goal
on `expense-tracker`, 1c judge gets rehearsal findings and test faults go back before approval,
1d stop a run, shorter build cap, device checks side by side.

## Intent

Know how often the factory needs the user, and stop two ways a build with no new commit wastes a run.

## Goals, non-goals

- Goals: a baseline from the existing runs; no check skipped or weakened.
- Non-goals: showing touches on the page; finding out whether `demo-sync.spec.ts` or the build was at
  fault in run `2026-12-01-a4d414`.

## Approaches

| | Empty build | Trade-off |
|---|---|---|
| **A (picked by the user)** | Recheck a commit not yet checked against the current "done"; otherwise fail and keep the earlier report | A builder that gives up still uses a build |
| B | Always recheck | Spends minutes on unchanged code and can hide a flaky test |
| C | The builder must say "blocked" with a reason | Adds a touch |

Touches are worked out from each run's `log.jsonl`. A counter in run state would start empty and
could drift from the log.

## Empty build

A build is empty when the builder says "built" and the commit has not moved.

- There is an earlier commit and no results for it under the current "done" (it was redefined, or a
  test fix replaced the tests): that commit goes to the checks as a build. It keeps the vendor of the
  builder that wrote it, so the judge still comes from another vendor. It passes only if it passes.
- Otherwise it is a failed build, as today. The next builder, and the escalation, get the earlier
  failure report followed by "the builder made no new commit" (that line once, however often).

## Touches

`factory record` prints, besides today's table, one row per run in `runs/`: run, phase, touches,
touches after the first approval, active minutes.

- A touch: approve (including one that finds `done.md` edited), answer, the user's own send back,
  fixing a test by hand, approving a test fix, shipping by hand or resuming a ship, a rollback the user
  starts, a logged hand edit, and a `shipped-by-hand` marker file.
- Not a touch: verdicts, test faults the factory sends back to itself, its own suspicions and
  rollbacks.
- A user action the log cannot tell from the factory's own gets logged distinctly from now on; for old
  runs the count is then a floor **(call)**.

## Checks

Tests for both empty-build cases and for the count, including a factory send-back that must not count.

## Left to the builder

Where the counting lives, column names, how user actions are told apart.
