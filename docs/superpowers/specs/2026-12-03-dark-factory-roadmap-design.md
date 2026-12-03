# Dark factory roadmap

Date: 2026-12-03. Status: approved by the user 2026-12-03.
Items marked **(call)** were decided by the writer, not by the user. Check them.

## Intent

The factory should do whatever task it is given with minimum to no supervision (user, 2026-12-03).

## Goals, non-goals, anti-goals

- Goal: fewer touches per run, then less time per run, then more kinds of task.
- Non-goal until a step needs it: page features that remove no touch (before/after pictures, a nicer
  recommendation, a confidence view) **(call)**.
- Anti-goals: fewer touches bought by weakening checks; success reported while a criterion is failing
  or unjudged; pushing or deploying outside the shipping rules.

## Constraints

Those of the stage 1 and shipping specs still hold: existing subscriptions, no new API keys, builder
never defines or runs its own checks, run state in files.

## Approaches

| | Order | Trade-off |
|---|---|---|
| **A (picked by the user)** | Remove touches, then widen | New kinds of task come late |
| B | Widen first (repos, task types, component trees) | Learns early what breaks, but every new kind of task inherits today's stalls |
| C | An advisor agent approves and answers for the user | Fastest drop in touches, but a model approves models with little evidence it judges well |

## Where we start (8 runs, all piano-coach, 2026-11-30 to 12-02)

- Every run needed an approval of "done".
- No change shipped without the user. Two of the three forced ships were of runs configured with
  `"protected": ["**"]`, which always asks; that setting is gone now. The third had confidence 50
  against a threshold of 80. So unattended shipping has not really been tried.
- One ship was rolled back. Its attack test "stopping just before the end and playing again" failed
  and was judged unsure; the next goal reported that behaviour as broken.
- Two runs hand-edited or looped: locked tests edited by hand twice (first run), "the builder made no
  new commit" stops in two others.
- Active time 27 to 131 minutes. The one-build bug fix took 40.
- Six verdicts, all yes, including on the rolled-back run, so a verdict does not yet mean "it worked
  in production".

## Measure **(call)**

A **touch** is anything the factory waited for or the user had to do after `new`: approve, answer,
send back, force a ship, ship or edit by hand. A verdict is feedback and is counted apart.
Each step is judged on touches per run and active time per run, from `log.jsonl`.

## Steps

Each step gets its own design and plan when it starts. Exit conditions are **(call)**.

### 1. Finish alone

From `approve` to preview or ship without a touch.

- Count touches and time per run in `factory record`.
- Give the judge the rehearsal findings when it rules on a failing test.
- Find why a builder ends with no commit, and recover from it.
- Send test faults back before approval without editing `done.md`.
- Stop a running run for good.
- Shorter build-step cap; iPad and phone checks side by side.
- Try a second web repository, chosen by the user, so fixes do not fit only piano-coach.

Done when 5 goals in a row, at least 1 in the second repository, reach preview or ship with no touch
after approval.

### 2. Ship alone

- Run failed attack tests on today's code, so "unsure" can be settled by evidence.
- Ship a preview run on request, without a script.
- Make the verdict and the record say whether the change held in production.

Done when 3 small bugs go from approval to deployed with no touch, and none is rolled back or judged
no.

### 3. Start alone

- Skip approval for a kind of task (first: `bug`, whose one test fails on today's code) once its record
  is good enough. The bar is decided in this step's design, from the data of steps 1 and 2.
- Questions the definer can answer with a stated assumption stop blocking.
- Whether an advisor agent (approach C) is worth it is decided here, against that record.

Done when a small bug goes from one sentence to deployed with no touch.

### 4. Widen

In order **(call)**: more web repositories; products that are not web apps; large goals split into a
tree of components with integration checks. Each is its own project.

## Left to later designs

How each item is built, the bar for skipping approval, which second repository, and which non-web
product comes first.
