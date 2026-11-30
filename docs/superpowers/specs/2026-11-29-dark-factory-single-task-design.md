# Dark factory, stage 1: one goal, one task, unattended

Date: 2026-11-29. Status: approved by the user 2026-11-30, including the login-leak risk under Isolation.
Items marked **(call)** were decided by the writer, not by the user. Check them.

## Intent

The user has several unconnected attempts at a dark factory (CIRCLE, TAKT, Proofline, vd, kdp-factory). They want one that takes a goal ("the North Star"), works until the goal is true, then stops. The long-term target is large goals ("a complete AI-driven telecoms core") handled as a tree of components, with escalation driven by confidence and feedback.

Stage 1 proves the leaf of that tree on one real goal:

> "Add a new feature in piano coach to show how the hands should be playing, rendering the pianist."

## Goals

1. One sentence in. The factory proposes what "done" means, with a sketch.
2. The user approves or edits that once. After that it runs unattended.
3. It builds in isolation, checks the result independently of the builder, and retries on failure.
4. It ends in one of two states: a **preview** the user can open, or an **escalation** with a specific question.
5. It never reports success while a check is failing or unjudged.

## Non-goals (later stages)

- Splitting a goal into a tree, re-planning, integration checks between components.
- Advisor agent. In stage 1 every escalation goes to the user.
- Track record that changes how much autonomy a kind of decision gets. Stage 1 only records the data.
- Pushing, opening PRs, merging or deploying.
- Several goals at once, a web UI, notifications beyond the terminal.
- A companion mobile app reaching the factory over Tailscale (raised by the user as a possibility, for a later stage). Stage 1 keeps run state in files so such a client can be added without changing the flow.
- Products that are not a web app in a git repository.

## Anti-goals

- The builder defines, edits or runs the checks that judge it.
- Passing by weakening a test, deleting one, or faking what a check looks for.
- Factory code depending on CIRCLE, TAKT, Proofline or vd. Borrow ideas only.
- The factory reaching production data or the user's credentials.

## Constraints

- New standalone project at `/home/valentin/code/active/dark-factory` **(call: name and place)**.
- The factory uses whatever the user already has: it is not tied to one vendor and requires no new API keys (user's decision). Found on this machine:
  - `claude` 2.1.332: `-p`, `--json-schema`, `--model`.
  - `agy` 1.5.16 (Antigravity): `-p`, `--json-schema`, `--model`, `--print-timeout`; Gemini models.
  - `opencode` 2.4.0: `run`, `--model provider/model`, `--format json`, no schema option; signed in to GitHub Copilot, with stored Groq, NVIDIA and OpenRouter keys.
- Docker 29 and Node 24 are available.
- TypeScript on Node 24, run directly, standard library first **(call)**.
- Follow `~/.claude/ENGINEERING_CONSTITUTION.md` where it earns its keep; the escalation and state rules are the domain, agent tools, Docker and git are adapters.
- `piano-coach`: Angular, `npm test -- --watch=false`, `npm run test:worker`, `npm run build`. A push to `main` can deploy. Its scores are licensed and never enter the repository. Uploading to production needs the user's approval.
- `piano-coach` opens with a built-in public-domain sample score and needs no backend for it. The sample has no finger numbers, and a wrong finger is worse than a blank (an existing rule of that project).
- The 26 November hand guide listed "seeing the hands" as a non-goal. This goal deliberately goes further; its other rules still hold.

## Approaches

| | What | Trade-off |
|---|---|---|
| **A (picked by the user)** | New program drives fresh agent runs; state in files | Survives long goals and crashes; must be written and maintained |
| B | Extend TAKT | Reuses cards, verification, hooks; brings Postgres and a flat board; reverses TAKT's move away from an unattended loop |
| C | One Claude Code session with a skill and subagents | Almost no code; context degrades on large goals and rules hold only if the model follows them |

The user picked A as a new thing that reuses ideas, and approved stage 1 as described above.

## The flow

```text
factory new <repo> "<goal>"   definer ──► done.md + checks + sketch
factory approve <run>         user reads, edits, approves; checks are frozen
factory run <run>             build ──► verify ──► preview
                                ▲          │
                                └─ fail ───┘        stuck ──► escalation.md
factory answer <run> "<text>" user answers; run continues
factory verdict <run> yes|no  user says whether the preview is what they meant
```

`factory` is a command-line program **(call)**. `run` stays in the foreground and exits when it reaches preview or escalation.

### Three roles, each a fresh run with no shared conversation

| Role | Sees | Can write | Produces |
|---|---|---|---|
| Definer | goal, repository (read-only) | its output folder | `done.md`, acceptance tests, sketch, or a question |
| Builder | goal, approved `done.md`, repository copy, last failure report | its repository copy | commits, or "blocked" with a reason |
| Judge | goal, `done.md`, sketch, screenshots, check output, diff | nothing | pass / fail / unsure per criterion, with evidence |

The builder does its own spec, plan and build inside one run. The program does not model those as steps **(call)**.

### Agent adapters

One adapter per command-line tool (`claude`, `agy`, `opencode`) behind one interface: role prompt and folder in, structured result out. The adapter validates the result itself, since not every tool enforces a schema. Adding a tool means adding an adapter.

A settings file lists, per role, an ordered preference of tool and model **(call: format and defaults)**.

- When a tool is out of quota, signed out or crashing, the next in the list takes over. When the list is exhausted, escalate.
- The judge uses a model from a different vendor than the builder's, and must accept images. If none is available, escalate.
- Image input and unattended behaviour of each tool are unverified; the plan starts by proving them.
- Whether each subscription's terms allow unattended use has not been checked.

### "Done"

`done.md` lists numbered criteria. Each is one of:

- **test**: a browser test written by the definer before any code exists, run against the served app. `done.md` states the contract the test relies on (accessible names, test ids) so the builder can meet it.
- **judged**: something only looking can settle ("reads as two hands, fingers distinct"). The criterion says in advance what to inspect, at which moments of the demo, and what counts as fail.

If the definer cannot make a criterion either one, it asks the user instead of inventing a vague one (CIRCLE §9).

The repository's existing tests and build are always criteria.

On `approve`, the program records hashes of `done.md` and the tests. Verification uses the frozen copies only.

### Isolation

- The builder works in a fresh **clone** of the target repository, not a git worktree, so it cannot touch the original's `.git`.
- Definer, builder, judge and verification all run in Docker containers **(call)**. Each gets only what its role needs: the definer a read-only clone, the judge no write or execute tools, with the diff treated as untrusted data. Only the run's folder is mounted. No home directory, no `.dev.vars`, no GitHub or Cloudflare credentials.
- Each agent container gets the login of the one tool it is running, and no other **(call)**. Logins are made separately for the factory, where the tool allows it, so they can be revoked without signing the user out. Verification containers, which execute the built code, get none.
- Known limit: the builder container has open network access (it needs the model service and npm), so the login it holds could leak. Egress filtering is left for later **(call)**.
- The user's global `CLAUDE.md`, plugins and hooks are not present in the container. The target repository's own instructions are.

### Verify

Done by the program, in a clean container, on a clean checkout of the builder's last commit:

1. Fail if frozen files differ, or if existing tests were removed or skipped (existing test files changed at all is reported to the judge) **(call)**.
2. Install, existing tests, build. Fail if the number of executed tests drops below the count taken on the untouched commit. Changes to test or build configuration and package scripts are reported to the judge **(call)**.
3. Serve the app, run the acceptance tests, take the screenshots `done.md` asks for. For movement, these are timed bursts of frames at the demo moments named in `done.md`; timing itself is asserted by browser tests **(call)**. Playwright lives in the factory's image, not in the target repository.
4. Run the judge.

Pass means every criterion passes. Any "unsure" escalates.

### When it stops and asks (stage 1 version of the confidence rule)

Confidence comes from evidence, never from an agent rating itself.

| Evidence | Action |
|---|---|
| All checks pass | preview |
| A check fails | new builder run with the failure report, up to 3 builds in total **(call)** |
| Third build fails | escalate |
| Judge says unsure | escalate |
| Builder says blocked, or that `done.md` is wrong | escalate |
| The goal reaches its limit of agent runs or time (default 12 runs, 4 hours, configurable) **(call)** | escalate |
| No tool is available for a role | escalate |
| An agent run crashes twice in a row on every tool listed for the role | escalate **(call)** |

`escalation.md` carries the goal, the stage reached, progress so far in one line, and the actual question (borrowed from CIRCLE §7). If an answer changes `done.md`, it needs `approve` again.

**What `answer` does (call):**

- The text goes to the next run of the role that was stuck.
- After failed builds or a double crash, it grants one more build.
- After a limit stop, the limit rises only by an amount the user states.
- On a judge "unsure", the user may rule that criterion pass or fail. The ruling is logged as the user's judgement, never as the judge's.

**Changing "done" (call):** any change to `done.md`, from an edit before approval, an answer, or a builder saying a test is wrong, goes back to the definer, which regenerates the affected tests. The user does not hand-edit test code. Then `approve` again. The definer run counts toward the limit.

### Preview

The program leaves the passing commit on a local branch it fetches into the target repository (`factory/<run>`), without checking it out, and prints one command to serve it locally. The user judges it in a browser on the computer; the factory's checks also run at iPad and phone viewport sizes in WebKit **(call: sizes and engine)**. Nothing is pushed. The user can load their own score from the device to see finger numbers.

### State and record

One folder per run under `dark-factory/runs/<id>/`, git-ignored **(call)**: goal, `done.md`, checks, repository clone, screenshots, reports, and `log.jsonl`. The log records every agent run (role, tool, model, duration, cost where the tool reports it), every check result, every escalation, every answer and the final `verdict`. This is the raw data for the later track record. The program can be killed and `run` resumes from the last finished step.

### Per-repository settings

A small file in the factory, `projects/piano-coach.json`: install, test, build and serve commands, and the served address. Not stored in the target repository **(call)**.

### Testing the factory itself

The agent adapters and the container runner are the boundaries to fake. The stop/retry/escalate rules and the frozen-check guard get unit tests named `shouldXWhenY`. One end-to-end run on a tiny fixture repository with fake agents. The real piano-coach goal is the acceptance run.

## Success

- The user types the pianist sentence, approves once, and returns to a preview without having intervened, and says `verdict yes`.
- An escalation with a question that was worth asking is an acceptable outcome of a single run; a preview that fails the user's eye is recorded as `verdict no` and counts against the checks.
- A deliberately broken build (a fixture) is never reported as done.

## Left to the builder

Prompts for the three roles, file formats, the Dockerfile, module layout, command output wording.
