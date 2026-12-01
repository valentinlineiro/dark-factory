# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
A web framework, chosen by the user over plain HTML. Which one is still open (Angular proposed: the
user's piano-coach uses it). The factory itself stays TypeScript on Node 24.

## Users
One person: the factory's owner, an expert, at the PC that runs it. They give it goals for their own
apps and come back when it needs a decision. Others may never use it; no accounts or onboarding.

## Product Purpose
The factory takes one goal for a web app in a git repository and builds, checks, attacks and ships it
with as little of the user as possible. The interface exists for the moments it does need them:
approving what "done" means, answering a question, deciding whether to ship, and saying afterwards
whether it worked. Success: the user decides quickly, from the page, without a terminal and without an
assistant translating.

## Positioning
It ships by confidence and escalates to the user when it is not sure, and it records whether it was
right.

## Operating Context
- Runs on one PC (WSL on Windows). A run takes from tens of minutes to hours.
- Everything about a run is files in `runs/<id>/`: state, log, progress lines, `done.md`, sketch,
  rehearsal, test results, screenshots, escalation text.
- Actions exist today as commands: new, approve, run, answer, fix-test, verdict, ship, rollback, record.
- The built app can be tried by running it in a container.

## Capabilities and Constraints
- From the page the user must be able to do all of it: start a run, approve, answer, try the build,
  ship, roll back, give a verdict.
- First thing on opening: what needs the user, with the decision ready to take.
- For a ship decision the user wants a short plain recommendation, the evidence, before and after,
  and a way to try the build.
- Run contents are written partly by models and containers and are untrusted.
- Pushing and deploying only ever happen on the user's explicit action or the factory's shipping rules.
- Success is never reported while a criterion is failing or unjudged.

## Evidence on Hand
Real runs under `runs/` (piano-coach), with their logs, screenshots and escalation texts, and the
record of confidence against outcomes (few entries; verdicts missing).

## Product Principles
1. Ask only when the answer is the user's to give, and make it answerable on the spot.
2. A recommendation first; its evidence one step away.
3. Say what was not checked.
4. Never act outward without a clear, deliberate action.
