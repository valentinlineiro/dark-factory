# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

dark-factory takes one goal for a web app in a git repository, gets the user to approve what "done" means, then builds, checks, attacks and optionally ships it unattended using agent CLIs in containers. `README.md` covers usage and limits, `PRODUCT.md` the product goals, `DESIGN.md` the page's visual system, `docs/superpowers/specs/` the design of each feature.

## Commands

Node 24. There is no build step for the factory: Node runs the `.ts` files directly.

```sh
npm ci && npm --prefix ui ci
npm test                                                  # unit and flow tests; containers are faked
node --test test/run.test.ts                              # one file
node --test --test-name-pattern='<regex>' test/flow.test.ts   # case-sensitive; matching nothing still passes
npm run typecheck
npm run smoke                                             # needs Docker, the image and the internet

npm --prefix ui test -- --watch=false                     # the page's tests (vitest + jsdom)
npm --prefix ui test -- --watch=false --include='**/app.spec.ts'
npm --prefix ui run build                                 # `factory ui` serves ui/dist
```

CI runs all of these except the single-test forms. There is no linter; `ui/.prettierrc` sets the page's formatting.

- `tsconfig.json` covers `src/` and `smoke/`, so `npm run typecheck` does not check `test/`.
- Because Node only strips types, use erasable syntax (no enums, namespaces or constructor parameter properties) and import with the `.ts` extension.
- The vitest tests do not type-check the page; the production build does.

## Architecture

**The run is a pure state machine.** `src/domain/run.ts` holds `RunState`, `Event` and `step()`: every phase change and every rule about when to retry, ask the user or ship lives there, with no I/O. `src/domain/` stays pure.

**`src/application/steps.ts` implements the commands and drives the machine.** `drive()` maps the current phase to a stage (`define-stage`, `build-stage`, `ship-stage`) until the run needs the user or ends. A stage runs agents or checks, then calls `apply()` (`context.ts`), which runs `step()`, saves `state.json`, appends to `log.jsonl` and writes `escalation.md`. State is saved at each step so a killed factory resumes where it was.

**Effects are injected through `Deps`** (container runner, tool home, git remote, notifications), built in `src/cli.ts`. `test/flow.test.ts` drives whole runs by faking them.

**Roles.** definer, builder, judge and attacker each have an ordered list of `{tool, model, vendor}` in `settings/tools.json`. `runRole` (`application/agent.ts`) falls back down the list and validates the JSON each agent answers with; prompts are in `prompts/`. The judge and attacker must not share the builder's vendor.

**Checks are run by the program, never by the builder** (`application/verify.ts`): the approved tests are frozen and hashed, the builder's commit leaves its workspace as a git bundle, and it is installed and tested in a fresh container with the app and the Playwright runner separated.

**Code and data are separate.** The checkout holds code; runs, record, logins, projects and settings live in the data home (`adapters/home.ts`: `$FACTORY_HOME`, else the checkout if it already has `runs/`, `records/` or `logins/`, else `~/.dark-factory`). A run is entirely the files under `runs/<id>/`.

**The page does not act on runs itself.** `src/web/actions.ts` turns a click into a CLI command line and `web/start.ts` spawns it detached, so the command does the work and checks again. A new command or option touches `cli.ts` (including `USAGE`), `cli-options.ts`, and `web/actions.ts` if the page offers it. The Angular app in `ui/` compiles `src/application/sheet-types.ts` directly, so that file must have no imports.

## Security boundaries

Changes here need care; the reasons are in comments at each site.

- Everything a container or model wrote is untrusted. Read it through `readOutput` / `noLinks` (no symlinks), and pass text to the terminal through `printable`.
- The judge's own words never go into the note the builder reads, nor does `RunState.fault`.
- Containers that hold a login or key run on an internal network whose only exit is the allowlist proxy (`image/egress-proxy.mjs`). Keys are passed by variable name, never on a command line, and redacted from output.
- Built code gets no login.
- The page's server can start a push to production: it listens on localhost and every API request needs the token and a local `Host`.

## The image

`image/` is what runs inside containers. After changing the Dockerfile, rebuild with `src/cli.ts init --rebuild` or `scripts/build-image.sh` (which copies this machine's agent CLIs into the image). `run-tests.sh` and `playwright.config.ts` are mounted at run time and need no rebuild.
