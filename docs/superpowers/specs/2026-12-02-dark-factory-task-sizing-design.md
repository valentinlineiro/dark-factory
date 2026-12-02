# Task sizing: a small bug gets one test

## Intent
Small jobs take hours because every goal gets the same process. A play-after-stop bug became 11
criteria and 9 tests; its first two builds took 31 and 16 minutes and passed none (run
`2026-12-02-3a8b01`). Match the proof to the task so the factory gets closer to manual speed
without needing the user more.

## Goals
- A small bug is defined by exactly one criterion and one test that reproduces it.
- The factory decides the size itself; the user sees it when approving.

Non-goals: the builder time cap, running screen sizes side by side, running failed attack tests on
today's code, splitting oversized goals.

Anti-goal: skipping proof. The project's own checks, the rehearsal on today's code, the attacker,
confidence and protected paths work as they do now.

## Approaches
1. **The definer decides, the program enforces (picked).** No extra user step or model call; it can
   misjudge, and the user sees the result at approval.
2. The user passes `--bug`. Predictable, but one more thing the factory needs from the user.
3. A separate sizing step. Independent of the test writer, but another prompt, call and failure.

## Design
- `prompts/definer.md`: size the goal first. `bug` means existing behaviour is broken and the goal
  asks only to fix it. Anything else, or doubt, is `full`. For `bug`: one criterion, one test that
  fails on today's code, no criteria for "keeps working". The reply becomes
  `{"status":"defined","size":"bug"|"full"}`.
- The program rejects a reply without a size, and a `bug` definition with more than one criterion or
  more than one test, the same way as any invalid definer output.
- The program writes the size as a line in `done.md`, so the terminal and the page show it unchanged.
- To overrule it, edit `done.md` before approving; the definer runs again and may change the size.
- A proposed test fix on a `bug` run must still have one test.

## My calls (correct any)
- The one criterion may be judged from a screenshot when the bug is only visual; one test takes it.
- Tests are counted from the spec source. A test generated in a loop is rejected for a bug.
- The size covers the whole test, on both screen sizes, as today.

## How we will know
Rerun the play-after-stop bug from commit `dda6887` with a one-sentence goal, ship nothing from the
comparison, and compare definition time, check time and the number of times the factory needs the user.

## Left to the builder
Where the size is stored, the wording of the rejection messages, and how tests are counted.
