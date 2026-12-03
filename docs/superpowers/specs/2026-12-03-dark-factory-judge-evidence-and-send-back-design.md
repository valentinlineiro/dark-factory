# Step 1c: the judge sees the rehearsal; send back before approval

Date: 2026-12-03. Status: approved by the user 2026-12-03.
Part of step 1 in `2026-12-03-dark-factory-roadmap-design.md`. Items marked **(call)** were decided by
the writer, not by the user. Check them.

## Intent

- Stop the judge blaming a build for something rehearsal already saw on today's code. In run
  `2026-12-02-3a8b01` rehearsal measured the demo ending after about 3 s on today's code; the judge
  later saw the same and blamed the build.
- Let the user send faulty tests back before approval without putting the words into `done.md`.

## Goals, non-goals, anti-goals

- Goals: the judge rules on a suspected test with today's-code evidence; one command sends back, from
  the terminal and the page.
- Non-goals: more automatic send-backs, or holding back approval while faults remain (the user picked
  send-back by the user only); rehearsal evidence for the fixer; running tests again when the judge is
  called.
- Anti-goals: a judge that clears a bad build because the symptom also shows on today's code.

## Approaches

| | What the judge gets | Trade-off |
|---|---|---|
| **A (picked by the user)** | Rehearsal's findings, test output and screenshots | Already on disk, no extra run time; older than a test fix approved later |
| B | Only the written findings | Smallest, but the judge cannot see the evidence |
| C | A fresh run of the failing tests on today's code | Matches the locked tests, but adds minutes and overlaps step 2 |

Send back: `answer` accepts a run awaiting approval. A new command would only duplicate it.

## The judge

When the judge looks at tests that failed two builds in a row, it also gets, apart from the build's
evidence and read-only:

- the last rehearsal's findings, including faults never sent back;
- that rehearsal's test output and screenshots, labelled as today's code, before any build.

Its instructions say:

- the rehearsal ran the tests as last defined; a test fix approved since is not in it;
- a symptom also seen on today's code is a reason to check whether the test measures it wrongly. It
  does not clear the build when `done.md` asks for that behaviour to be added or fixed;
- "unsure" stays the answer when the evidence cannot settle it.

If a run has no rehearsal output (the app did not start, or an older run), the judge works with what
there is. A blamed test still only gets a proposed fix that the user approves.

## Send back

- `factory answer <run> "<text>"` on a run awaiting approval sends the text to the definer, which
  rewrites "done" and rehearses it again. `done.md` gets no "Send back" section.
- `--add-runs`, `--add-hours` and `--rule` are refused there with a message, not silently dropped.
  `--redefine` is accepted and changes nothing. **(call)**
- If the user also edited `done.md`, the definer is told to keep that edit and act on the text.
  **(call)**
- The page's "Send back" runs the same command.
- It counts as a touch, as a send-back does today.
- Automatic send-backs stay at two per run; a user send-back does not renew them. **(call)**
- Escalated runs answer as today. README says the new use.

## Checks

Tests that the judge is given the rehearsal findings, output and screenshots; that a run without them
is still judged; that `answer` before approval redefines with the user's words and leaves `done.md`
alone; that the refused options are refused; and that the page's button no longer writes to `done.md`.

## Left to the builder

Where the evidence sits in the judge's view, the wording of the prompt and messages.
