# Ship by confidence

Stage 2. It builds on `2026-11-29-dark-factory-single-task-design.md` and reverses one of its
non-goals: for projects that opt in, the factory merges and deploys without asking.

## Intent

The factory should finish the job. After the checks pass, an adversarial reviewer tries to break the
change. If it survives and confidence is at least 80%, the factory ships it. Otherwise a human decides.
The user calls this true L5: escalation driven by confidence.

## Goals

- Passing checks, survived attack, confidence at or above the threshold: merged, deployed, confirmed.
- Everything else reaches the user with the reasons, enough to decide without opening run files.
- Every confidence number is recorded against what happened later, so the threshold can be corrected.

## Non-goals

Component trees, the advisor agent, the companion app, running database migrations, uploading scores,
staged or canary rollout, monitoring production after the deploy and smoke test.

## Anti-goals

- Saying "shipped" before the deploy and smoke test have succeeded.
- An agent that can push, deploy, or read GitHub or Cloudflare credentials.
- Counting silence from the user as a success.

## Constraints

Unchanged from stage 1: no API keys; a container gets only the login of the tool it runs; containers
that run the change get no login; the host never runs `git` where a container can write; success is
never reported while a criterion is failing or unjudged. New: piano-coach is licensed material, so no
score or PDF may reach its repository.

## Approaches

| | How confidence is produced | Trade-off |
|---|---|---|
| A | The reviewer states a number | Cheapest; a confident wrong reviewer ships |
| B | Three reviewers vote | Three times the cost; weak spare reviewers; shared blind spots |
| **C** | Proof first (checks, then attack), then a number recorded against outcomes | More moving parts; the number starts uncalibrated |

The user picked **C**. At the start its number is no better calibrated than A's.

## Flow

    build → checks → judge ──▶ attack ──proven defect──▶ build again
                                 │ none
                      protected files? ──yes──▶ user
                                 │ no
                      confidence ≥ threshold? ──no──▶ user
                                 │ yes
                      push main → deploy → smoke ──fail──▶ revert, tell user
                                 │ ok
                              shipped

A project without the ship setting stops at preview, exactly as in stage 1. The user still approves done.md
before anything is built, in every project.

## Opting a project in

`projects/<name>.json` gains an optional `ship` block: branch (`main`), deploy workflow file
(`deploy.yml`), threshold (default 80), extra protected paths. Without it nothing ships.

**Precondition for opting in:** the deploy secrets are only available to a job that runs no code from
the change. Today piano-coach's `deploy.yml` gives the Cloudflare token to every step. It must be split:

1. test and build, with no secrets, uploading the built files;
2. a fresh checkout, `npm ci --ignore-scripts`, download the built files, apply the existing
   migration refusal, `wrangler deploy`, smoke test. Only this job has the token.

That change is prepared separately and pushed only with the user's approval. The factory cannot verify
it; adding the `ship` block states that it is done.

## Attack

- Runs after the judge passes. A fresh session of the strongest model (Opus 5.5), never the builder's
  vendor, separate from the judge.
- It is read-only, like the judge: it reads the code, diff, done.md and check output. It does not run
  anything. Code it wrote or read is never run beside its login.
- It answers with attack tests (Playwright, in the style of the frozen ones). The program runs them in
  the same login-free containers as verification, on both screen sizes.
- A failing attack test is a candidate defect. The judge, in another session, rules whether it is a
  real defect or a wrong test. Real: the change goes back to the builder with the test and its output,
  and counts against the build limit. Wrong: dropped, and noted.
  An unsure ruling escalates. No builds left escalates. A test that cannot run is dropped and noted.
- A proven attack test joins the checks for the rest of the run (call made while writing).
- The attacker then sees the results and gives: confidence 0–100 (the chance the user would neither
  complain nor want it undone), what it could not check, and concerns it could not turn into a test.
- A missing or unreadable confidence escalates. It is never assumed.
- Attack tests that ran are kept with the run. They are not added to the target repository.
- Agent run limit for shipping projects: 20 (each attack uses up to 3).

## Protected changes

These always go to the user, whatever the confidence. The program decides from the diff:

- `.github/**`
- `package.json`, lockfiles
- `wrangler.jsonc` and other Cloudflare settings
- `migrations/**`
- score and document files (`*.pdf`, `*.mxl`, `*.musicxml`, `*.xml`) and other new binary files
- anything the project adds to the list
- the project's own list of config files its checks depend on

Edited tests are not protected: the judge rules on whether they weaken anything (user's decision,
after the first shipping run, where added tests alone sent the change to the user). Weakening includes
an existing assertion rewritten to expect behaviour done.md does not ask for.

The attack still runs first, so the user gets its findings and number.

## Shipping

- Done by the program with the user's own git and `gh` logins. No agent takes part.
  `new` refuses a shipping project when `gh` is not signed in. A rejected push escalates.
- The user's local checkout is not updated; they pull when they want to.
- At `new`, a shipping project must have its local base equal to the remote branch.
- Before pushing, the remote branch must still equal that base. If it moved, escalate.
- The push is a fast-forward of the verified commit, from the host-owned repository. Never forced.
- The commit being pushed is recorded before the push, so an interrupted run resumes by looking at the
  remote and the workflow instead of pushing again.
- The program waits for the deploy workflow of that commit (30 minutes at most). Success: `shipped`.

## Rollback

- Deploy or smoke failure: push a new commit that restores the base tree, wait for its deploy, tell
  the user what happened. Never a force push, never a second automatic attempt.
- Also when the workflow failed before deploying, so `main` does not keep a bad commit.
- Unknown result (timeout, workflow not found, `gh` error): do not roll back. Tell the user.
- `factory rollback <run>` does the same on the user's request after a successful ship.

The smoke test checks only the login page and redirects. A broken feature will pass it.

## Asking the user

The escalation states the confidence, the threshold, protected files, the attacker's concerns and
unchecked items, and the judge's reasons. (Stage 1 left the reasons out.) The user can:

- `factory ship <run>`: ship it anyway. Recorded as the user's decision, not the factory's.
- `factory answer <run> "<text>"`: send it back to the builder.
- do nothing.

## Track record

One append-only file outside `runs/`, kept: run, project, goal, confidence, threshold, who decided,
what shipped, rollback, and the user's `factory verdict <run> yes|no`, now also accepted after
shipping. `factory record` shows, per confidence band, yes, no, rolled back, and unknown.
The threshold is changed by the user, never by the factory.

## Accepted risks

- The number is a model's estimate. Early on nothing shows what 80 means.
- The attacker and judge read text the builder wrote and can be talked into passing it.
- App code, including the login code in `worker/`, can ship on confidence alone. Deployed code can
  read the database and Worker secrets.
- The builder keeps open network access, as in stage 1.
- The user's GitHub login on this machine can push; a bug in the ship step acts with it.

## Left to the builder

State names and module layout (following stage 1's structure), prompt wording, polling interval,
record file format, and testing the ship and rollback steps against a local stand-in remote and a
fake `gh`, never against piano-coach's real one.

## Proof it works

One real goal on piano-coach that ends either `shipped`, or escalated with reasons the user can act
on. Both are correct results. The first real ship needs the `deploy.yml` change in place.
