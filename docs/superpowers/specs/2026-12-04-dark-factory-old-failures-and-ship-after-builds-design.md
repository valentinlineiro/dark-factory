# Attacks that fail on today's code; shipping after the last build

Date: 2026-12-04. Status: approved by the user in conversation 2026-12-04.

## Intent

Run `2026-12-04-ffeca1` spent its last builds and then could only be shipped with a script. One attack
it stopped on also fails on today's code, and `factory ship` refused a run that was out of builds.

## Approaches (failed attacks)

- **A, picked:** failed attacks are also run on today's code; the judge is told, and may rule `old`.
  No extra stops; relies on the judge reading the goal.
- B: never send such a failure to the builder, ask the user. Predictable, but interrupts when the
  builder should finish the job.
- Rejected: ignoring them. In a bug fix, an attack failing today may be the bug itself, left unfixed.

## Design

- A failed attack that also fails on the untouched commit may be ruled `old`: it fails there too and
  neither the goal nor "done" asks for that behaviour. `old` for a test that did not fail today is
  read as `unsure`. An `old` failure is not sent back and is not kept as a check; it is named in the
  progress log and the attack table. It does not count as an attack survived.
- `factory ship` also accepts a run out of builds whose last build passed every criterion, so only an
  attack stopped it. With a criterion failing it is still refused. The page gets no button for this.

## Non-goals

A button on the page; shipping a run stopped by a limit on agent runs or time.
