# Step 1d: stop a run, a shorter builder cap, screen checks side by side

Date: 2026-12-03. Status: approved by the user 2026-12-03.
Last part of step 1 in `2026-12-03-dark-factory-roadmap-design.md`. Items marked **(call)** were
decided by the writer, not by the user. Check them.

## Intent

Let the user end a run for good, stop a hung builder from holding a run for hours, shorten the checks
where that is safe, and tell the user at approval that they can send "done" back.

Today nothing stops a run ("Set aside" only hides it). One 45-minute limit covers every step and a
timed-out tool is tried again. iPad and phone tests run one after the other.

## Goals, non-goals, anti-goals

- Goals: the four items above.
- Non-goals: resuming or deleting a stopped run; trying side-by-side checks on `piano-coach`; a lower
  limit for any step but the builder.
- Anti-goals: faster checks bought with retries or skipped tests; stopping a run halfway through a push.

## Approaches (stopping)

| | How | Trade-off |
|---|---|---|
| **A (picked by the user)** | `stop` ends the working process, removes the run's containers, marks the run stopped | Immediate, even when the factory hangs; must confirm the process is the factory |
| B | A note the working process notices | Nothing killed from outside, but every long wait must watch for it, and a hung process never would |

## Stop

- `factory stop <run>` ends the process working on the run, if any, removes the run's containers and
  marks the run `stopped`. The folder stays. No command changes a stopped run afterwards.
- A process number can be reused: only a process that is the factory is ended.
- It is refused, and nothing is ended, while the run is shipping or once it has pushed: the message
  points to `factory ship` or `factory rollback`.
- It is also refused on a run that is finished: preview, shipped, reverted or already stopped.
  **(call)**
- A run still measuring today's tests (no state yet) is ended too; its folder stays and cannot be
  resumed. **(call)**
- It counts as a touch. **(call)**
- The page gets a "Stop" button that asks for confirmation. Unlike every other action it works while
  the factory is busy with the run.

## Builder cap

- `settings/tools.json` gets a builder limit of 20 minutes. Without it, the step limit applies.
  **(call)**
- A builder that times out is not tried again; the next builder tool continues in the same workspace.
  When none is left, the run asks the user, as it does today when no tool can do the work.
- The other steps keep 45 minutes.

## Screen checks side by side

- A project setting, off by default, runs the iPad and phone tests at the same time in the same test
  container. It is on for `expense-tracker`; `piano-coach` stays as it is.
- It applies wherever the tests run: rehearsal, checks, attack tests and the check of a proposed test
  fix.
- Both reports and all screenshots are produced as today, and neither screen's output gets lost or
  mixed line by line into the other's. **(call)**
- A run copies its project settings when it starts, so only new runs are affected.

## Approval message

It also says: or send it back with `factory answer <run> "…"`.

## Checks

Tests that `stop` ends a working process and marks the run; that it is refused when shipping, pushed or
finished, and never ends a process that is not the factory; that later commands refuse a stopped run;
that the page allows it on a busy run; that a timed-out builder moves to the next tool within the
builder limit while other roles keep theirs; that the side-by-side setting runs both screens and keeps
both reports. The builder also runs `expense-tracker`'s tests both ways in a real container and
compares.

## Left to the builder

How the factory process is recognised and ended, names of settings, wording of messages, the button's
place.
