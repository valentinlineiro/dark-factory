# Dark factory: progress reports

## Why
A run is silent while a step works (writing the tests took 20 minutes), nothing says when it needs the
user, and the user had to ask for progress.

## Goals
- While a run works, timed lines say what it is doing; the same lines are in `runs/<id>/progress.log`.
- A Windows pop-up when the run stops: it needs approval or an answer, a preview is ready, it shipped,
  it rolled back, or the factory crashed.

## Non-goals
Phone alerts, a status page, pop-ups per step, new dependencies.

## Constraints
All earlier ones hold. No text written by a model or a container reaches the pop-up, which is launched
through PowerShell: it shows only fixed words and the run id. Lines shown in the terminal have control
characters removed. A failing pop-up or progress file never stops a run.

## Approaches
- **A (picked by the user): lines at the PC plus a Windows pop-up.** Nothing leaves the machine; not
  seen away from it.
- B: push to a phone through an outside service. Reaches anywhere; run details leave the machine.
- C: a local status page. Best overview, most code, and the user has to look.

## Lines
Each is `HH:MM  text`, local time:
- a stage starting
- an agent starting (role, tool, model) and finishing (minutes, or why it failed)
- "still <stage> (N min)" every 5 minutes of one stage
- the rehearsal's summary, and the check results (how many criteria pass, which fail)

The pop-up is its own adapter, so a phone channel can be added beside it later.
