# dark-factory

Give it one goal for a web app in a git repository. You approve what "done" means once; it builds and
checks unattended until there is a preview or a specific question. Nothing is pushed or deployed,
unless the project opts in to shipping (below).

Design: `docs/superpowers/specs/`. Tool facts and subscription terms: `docs/probe.md`.

## Where your data lives

The checkout holds only code. Runs, the record, tool logins, project files and your settings live in the data home,
which `src/cli.ts home` prints: `$FACTORY_HOME` if set, else `~/.dark-factory`. A checkout that already holds runs,
records or logins keeps using itself, so nothing changes until you move out:

    src/cli.ts migrate              # moves runs, records and logins to ~/.dark-factory and copies projects/

It refuses while a run is being worked on, or when the new home already has files. Settings: put your own at
`<home>/settings/tools.json`; without one the factory uses the checkout's `settings/tools.json`. A project's file
(`<home>/projects/<name>.json`) may say `"repo": "~/code/app"`; without it the repository is the folder `<name>`
beside the checkout. Upgrading is then `git pull`.

## API keys instead of logins

By default each tool signs in with an account (`factory login <tool>`), and a copy of that login goes into every agent
container. To use pay-per-token API keys instead, which does not put a subscription behind an unattended pipeline,
start from `settings/tools.keys.json`: copy it to `<home>/settings/tools.json`. It sets `"auth": {"claude": "key",
"opencode": "key"}`, and its roles use Claude for the definer, judge and attacker and OpenCode for the builder
(`google/gemini-4-hydrogen`, then `openai/gpt-5`).

- **Where the keys go.** Export `ANTHROPIC_API_KEY`, and for OpenCode the key of the provider whose model you
  use (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENCODE_API_KEY`, `OPENROUTER_API_KEY`), or put `NAME=value` lines in
  `<home>/keys.env`, which must be private to you (`chmod 600`) or the factory refuses it. A key already in the
  environment wins over the file.
- **How they travel.** Into agent containers only, by name: the value is never on a command line. A keyed tool gets
  an empty home, no login. Any output that quotes a key's value has it replaced before it is logged.
- **Two vendors are needed.** The attacker may not be the builder's vendor. With Claude as judge and attacker, the
  builder must be another provider, as in the template.
- **`agy` has no key mode**: Antigravity signs in with an account, so a keyed setup does not use it.
- **Limit what a key can spend**: set a budget on the provider's account. The builder can read its own environment,
  as it could read a copied login, and the egress list only keeps it from sending the key anywhere else.
- `doctor` says plainly which key is missing, and which providers reject the ones given. The template's models and
  its egress hosts (`api.anthropic.com`, `generativelanguage.googleapis.com`, `api.openai.com`) were checked only
  with invalid keys: each provider answered through the proxy and refused the key.

## Quick start

### Installing and upgrading a release

Download the release's tarball from its page, unpack it anywhere (for example `/tmp`) and run, the first time only:

    node /tmp/dark-factory-<version>/src/cli.js upgrade

`factory upgrade` is the only way a release gets deployed, and it needs no root and no other machine: it asks GitHub for the latest
release of the repository (`repo` in the release's own `release.json`), downloads it, refuses it unless it is the sha256 the release
published, unpacks it to `<home>/releases/<version>`, runs that release's `init --login` and `doctor`, and only then points
`<home>/current` and `~/.local/bin/factory` at it. A release that fails its checks is removed and the running one stays (its image
is put back). It refuses while a run is being worked on, keeps the previous release beside the new one, and says so when another
`factory` earlier on your PATH would keep running the old one. Anyone who can publish a release of the repository can deploy it
this way: the only check is that the download is what the release published.

A release ships `src/` already compiled to JavaScript (`scripts/compile.ts`), so `factory home` answers in ~40 ms instead of ~110; a checkout runs the TypeScript as it is.

You need Node 24, Docker, git, and an API key from Anthropic and from one more provider (see "API keys" above).

    src/cli.ts init                 # checks the machine, makes ~/.dark-factory with starter settings, builds the image
    export ANTHROPIC_API_KEY=…      # and OPENAI_API_KEY or GEMINI_API_KEY for the builder, or put them in ~/.dark-factory/keys.env
    src/cli.ts doctor               # every tool must be in the image and signed in; asks no model
    src/cli.ts doctor --probe       # then every model must answer (spends quota)
    src/cli.ts ui                   # then add a project file for your repository (below) and start a run

`init` is safe to run again: it keeps your settings and skips an image that is already built (`--rebuild` builds it again).
The image installs Claude Code and OpenCode itself, at the versions the factory was checked with. `init --login` is the
other way: your own account logins and the CLIs installed on this machine, as in Setup below.

**`agy` on a release install.** Antigravity has no public installer, so a release's image does not carry it and `init` writes
the account settings without it. If you have the binary (an x86-64 Linux executable), `factory tool add agy <path>` keeps it
in `<home>/tools/agy` and layers it on the release image (the same one, by digest, so `df.release` stays); every `init`, and
so every upgrade, layers it again. Then `factory login agy`, and put `agy` back in the roles of `settings/tools.json`
(the checkout's `settings/tools.json` has the entries). `factory tool remove agy` goes back to the plain release image.
You are trusting that binary with the login a run holds, as with any CLI in the image.

### Help and tab completion

`factory` alone lists every command; `factory help <command>` (or `factory <command> --help`) shows one with its options.
A mistyped command gets a suggestion and exit code 2; a wrong argument shows that command's usage. `NO_COLOR` turns bold off.

Tab completion for bash (commands, options, run ids, `yes|no`, tool names):

    mkdir -p ~/.local/share/bash-completion/completions
    factory completion bash > ~/.local/share/bash-completion/completions/factory

Open a new shell. The commands, options and their help live in `src/application/help.ts`: a test fails if an option exists without help.

## Setup

    scripts/build-image.sh          # again after an agent CLI updates
    src/cli.ts login claude         # in a real terminal
    src/cli.ts login agy            # quit once signed in
    src/cli.ts login opencode       # your OpenCode account
    scripts/probe.sh <tool> <model>
    src/cli.ts doctor               # no model is asked: each tool in the image and signed in, each role has a tool
    src/cli.ts doctor --probe       # asks every configured tool and model one question, as a run would

`factory quota` says how much of each subscription is left, from the usage commands of the tools installed on the machine (`claude -p /usage`, `agy usage`, run together, a few seconds; the quota is the account's, so they must be signed in with the account the factory uses, and no container or login copy is involved; the factory's own environment, API keys included, is not passed to them;
no model is called): one line per limit with the percent left and when it resets. A reading it cannot understand is shown as
unknown, never as 100%. The account's quota is shared with whatever else uses that account, including you.
Every `claude` and `agy` attempt is measured: the same reading before it (the last one when it is under five minutes old) and after it goes to
`records/usage.jsonl`, and `factory quota` shows the mean percent an attempt costs per tool, role and limit. The mean is of the
sum, since the readings are whole percents; it runs high while you use the same account yourself, which is the safe side.
The quota is kept for you: `limits.quotaReserve` (default 20) is the percent of the week the factory leaves alone.
When claude says its sign-in is about to end ("this sign-in ends between 2026-12-26 and 2026-12-29", which it prints on stderr only in the last days), `factory quota` and `factory doctor` repeat it with the command that renews it; `doctor` repeats what the last reading said.
`factory approve` stops, and says when the limit resets, if some role has no tool whose weekly quota covers the run's worst case
(`agentRuns` attempts × the measured cost of an attempt, or an assumed 2% until some are measured) and still leaves the reserve.
A tool with nothing to read (OpenCode's free model) never blocks. Before each `claude` or `agy` attempt the same reading is taken:
below the reserve, with the five-hour window empty, or unreadable, the attempt does not start and the role moves to its next tool.
The page (`factory ui`) shows, in its header, the week with least left of each tool, marked when it is below the reserve; the
title says when it was read. It shows the last reading kept in `records/quota/<tool>.json` (written by `factory quota`, by each
attempt's reading and by the forecast at approve) and never starts a reading itself.

Which tool and model each role uses, and the limits: `settings/tools.json`. Run `doctor` after editing it or signing in: it asks no model, so it is free and gives the same answer every time (it starts no container either: what the image holds is read from `records/image.json`, which `init` and `tool add|remove` write, and `doctor` says to run `init` when the release or the added tools changed since)
(exit 1 when a role has no ready tool, or no tool outside the builder's vendor can attack it). Run `doctor --probe` after an
agent CLI updates and before leaving a run unattended: free and preview models are withdrawn or run out of quota without notice.
It names each one that fails, in a few words, and warns when a role is down to one working tool (exit 1 when a role has none).
The probe saves its result in `records/doctor.json`, and `new`, `run`, `approve`, `answer`, `recheck` and `fix-test` print a warning
(they do not stop) when that result is missing, a week old, found problems, or was for different tools. Only list a tool as judge
once it passes every probe, including `login-private` and `judge-image`.
A builder gets `builderMinutes` instead of `stepMinutes`; one that runs out is not retried, and the next
builder tool goes on in the same workspace.
Every container is capped at `limits.memoryGb` (default 6, swap included), so a runaway build is killed instead of
the machine. A command that starts containers needs `limits.minFreeGb` (default 20) free: if it is short, it prunes finished runs
older than 14 days first, and refuses only if that is not enough.
`src/cli.ts prune [--days 14] [--dry-run]` removes the checkouts and installs of runs that finished (shipped,
reverted, stopped) more than that many days ago and that nobody holds. State, log, criteria, screenshots and
`host.git` stay, so the page, the record, verdicts and rollback keep working.
Each target repository needs `<home>/projects/<name>.json` (see `projects/piano-coach.json` in the checkout for an example).
Set `"cpus"` there to the processor count of the machine that gates your deploy: install and checks get
that many, so tests that only fail on a smaller machine fail here first.
`"viewports"` lists the screen sizes the tests run at (default `["ipad", "phone"]`; also `phone-portrait`,
`ipad-portrait`, `desktop`, all WebKit). A test passes only if it passes on every one listed.
`"kind": "api"` makes the project an API: tests use only Playwright's `request` fixture (no browser), run once,
and every criterion is a test (no screenshots, nothing judged by eye). The definer, fixer and attacker are told so
(`prompts/api.md`). Give it `serve` and `url` like any project; the rest of the pipeline is the same.
`"sideBySide": true` runs the screen sizes at once. They then share the machine, so leave it off
where tests depend on timing until a trial shows they hold up.

## Use

    src/cli.ts new <repo> "<goal>"
    src/cli.ts approve <run>
    src/cli.ts run <run>
    src/cli.ts answer <run> "<text>" [--add-runs N] [--add-hours H] [--rule ID=pass|fail] [--redefine]
    src/cli.ts verdict <run> yes|no

    src/cli.ts ship <run>        # ship what the factory would not, or resume a ship that stopped
                                 # (a run out of builds too, if only an attack stopped it, and a
                                 # preview once its project has "ship"; --project <name> if not the folder's)
    src/cli.ts rollback <run>
    src/cli.ts stop <run>        # end the work and the run for good; not while it is shipping
    src/cli.ts record            # the north star (clean ships), confidence against what happened, touches and time per run

The definer sizes each goal. A `bug` (broken behaviour, only to be fixed) gets one criterion and one
test; anything else is `full`. The size is the first line of `done.md`. To overrule it, say so in
that file before approving. Keep a bug's goal to the bug.

Before approval, `answer` sends "done" and its tests back to the definer with your words, as the page's
"Send back" does.

`npm link` makes these available as `factory`. Everything about a run is in `runs/<id>/`.

While it works, a run prints timed lines, also kept in `runs/<id>/progress.log` (`tail -f` it from
another terminal). On WSL a Windows pop-up appears when it stops: it needs you, finished or crashed.

Before asking you to approve, the factory runs the new tests on today's code and has the judge check
them and their screenshots. Faulty tests go back to the definer, twice at most; what is left is shown
to you with the number of tests that already pass.

## Your hook on every stop

Each time a run stops (it needs you, finished or crashed), the factory runs `<home>/on-stop` if that file is there and
executable. It gets no arguments and its output is dropped. The factory does not wait for it, and it cannot stop a run.
The command that called may still hold the run, so a script that reads it should wait for its parent process to end.

## The page

    npm --prefix ui ci && npm --prefix ui run build     # once, and after the page changes
    factory ui                                          # prints a link that carries the key

It shows what the factory is waiting for and lets you approve, answer, ship, roll back, stop a run and
give a verdict. It listens on this machine only, needs the key in the link, and runs the same commands as
the terminal, one at a time per run. Stopping it does not stop a run.

The header's "Machine" opens this machine's view: the installed release and whether a newer one exists (asked of GitHub at most every half hour), and the same checks as `factory doctor` without a model (image, sign-ins, roles). It only tells you: updating stays `factory upgrade` in a terminal on the machine, because it replaces the software the page itself runs from.

`factory ui --tailscale` serves it on this machine's Tailscale address instead of localhost, so your other
devices (phone, iPad, laptop) can open it without an SSH tunnel. It listens on that address only (not the
LAN, not localhost) and answers only to that address and the machine's MagicDNS name; the key in the link
is still required. The traffic is plain HTTP inside the WireGuard tunnel. Anyone your tailnet's access rules
let reach the machine can reach the port, so the key is what stands between them and "ship": keep the link
private. The key is new at every start, so a stopped page leaves no working link behind.

`--keep-key` keeps the key in `<home>/ui-key` (mode 600) instead, so the link survives a restart: that is what a service needs. The
host's playbook runs `factory ui --tailscale --keep-key` as the user service `factory-ui`; `factory upgrade` restarts it on the
new release. Delete the file to retire the old link.

## Faulty tests

When the same test fails two builds in a row, the judge says whether the build or the test is at fault.
For a test, the definer drafts a change to the tests only, which must not make a test that fails on
today's code pass there nor touch an attack test, and the run waits: `factory approve <run>` locks it and `factory run <run>`
rechecks the same build; `factory answer <run> "…"` drops it and builds again.

    src/cli.ts fix-test <run> "<what is wrong>"   # start the same by hand, for example a mistimed screenshot

## Shipping by confidence

Add to `projects/<name>.json`:

    "ship": { "branch": "main", "workflow": "deploy.yml", "threshold": 80, "protected": ["worker/**"] }

(`threshold` and `protected` are optional.) After the checks pass, an attacker writes tests to break
the change. A failure the judge calls real goes back to the builder. Failed attacks also run on today's
code; one that fails there too, for behaviour nobody asked for, is ruled old and not sent back. Otherwise the attacker gives a
confidence, and at the threshold or above, once the project has earned it, the factory pushes one commit to the branch, waits for the
deploy workflow (its job named `deploy` must succeed, so auto-deploy has to be on), and reverts if it fails. Workflows, dependencies, Cloudflare settings, migrations,
score files, new binaries, links, `.env*`, `.dev.vars*`, `.wrangler/` and the project's `configFiles`
always come to you. Edited tests do not: the judge rules on whether they weaken anything, including an
old assertion rewritten to expect behaviour the definition of done does not ask for. Any failing
acceptance test fails the check, whether or not a criterion names it.

**Allowlist.** The factory clones from and pushes only to repositories you registered: `factory register <owner/repo>` (and `factory unregister <owner/repo>`). `register` needs the GitHub App below and refuses a repository the app is not installed on, so the two steps that let the factory work on a repository are yours: install the app on it, then run the command. A repository can never register itself, because its contents are not trusted. For any other, `new` refuses to start a run with `ship` in its project file, and a run that already holds one stops before it pushes (a rollback is still allowed). Merging and deploying stay yours there (agent-hub's rule). `register` records the repository in `<home>/registered.json`, creates or completes `projects/<name>.json` (`repo`, and `ship` with url, branch and workflow; any other setting you had stays) and clones it into the project's `repo` folder. A new project file holds only that: add `install`, `checks`, `serve`, `url`, `testFiles` and `configFiles` before the first run.

**Credentials: a GitHub App instead of a login or a token.** Without setup the factory uses your `gh` and `git` logins. For a host that should hold no login of yours, create a GitHub App (Contents: read and write, Actions: read, Metadata: read; **no** Workflows permission, so it cannot touch `.github/`), install it only on the repositories the factory may ship to, and put its private key in the data home with `chmod 600`. Then add `<home>/github-app.json`:

    { "appId": "123456", "installationId": "7890123", "keyFile": "github-app.pem" }

(`keyFile` is relative to the home, or `~/…`.) From then on every `ship` asks GitHub for a token that lasts an hour and works on that one repository, and hands it to `git` and `gh` through their environment: it is in no file and no argument. A new project is a repository added to the installation, then `factory register`; nothing else changes. The key is refused unless only you can read it. It needs `curl` on the host. The origin of a shipping repository must be an https url.

**Self-hosted Forgejo.** To ship to a Forgejo instance (alongside or instead of GitHub), add `<home>/forgejo.json`:

    { "url": "https://forgejo.example.ts.net", "user": "valentin", "tokenFile": "forgejo-token" }

(`tokenFile` must be mode `600`, holding a Forgejo access token with `write:repository`.) Register a Forgejo repository with `factory register --forge forgejo <owner/repo>` (or without `--forge` when only `forgejo.json` is set); non-mirror repositories the token can push to are accepted, tokens travel only through `git` environment variables and `curl` stdin, and deploy polling reads `/api/v1/repos/<owner>/<repo>/actions/tasks`.

With the app, nobody pulls by hand: `new` first brings the project's repository (its `repo` setting) to origin's head, cloning it from `ship.url` when it is missing and fast-forwarding it otherwise. It only ever clones a registered repository, and it stops with an error, touching nothing, when the clone has uncommitted changes, is on another branch or has commits origin does not.

**Only add `ship` when the deploy secrets are in a job that runs no code from the change.** A step that
installs, tests or builds beside a deploy token lets any shipped change read it.
The factory reads the repository's workflows before every run that may ship and refuses a job that has a secret and
also runs a package script, an install without `--ignore-scripts`, a script file of the repository or a local action.
It reads lines, not a shell, so a script that calls another cannot be seen. To ship anyway, set
`"acceptSecretsExposure": true` in `ship`.

Needs `gh` signed in, an `origin` on GitHub, and a checkout equal to the remote branch. Your checkout
is not updated: pull when you want to. After shipping, say `factory verdict <run> yes|no`; no answer
is recorded as unknown. The threshold is yours to change.

Unattended shipping is earned: until three of the project's changes shipped at or above the threshold have a
`yes` verdict, and none at or above it was rolled back or answered `no`, every ship waits for you, whatever the
confidence. Give verdicts: no verdict counts for nothing.
Once a project has earned it, a rating at or above the threshold gets a second rating from the judge's tools, with fresh
eyes on the same test results; the lower of the two counts, and a second rating that cannot be had counts as none, so
you are asked. Projects that have not earned it skip the extra call.

## Known limits

- Agent containers hold a tool's login but reach only the hosts in `egress` (`settings/tools.json`), through
  a proxy container, `df-egress`, that the factory starts on first use and leaves running; they have no other
  route out. A host on that list still carries data: the provider APIs and `registry.npmjs.org` accept uploads
  from anyone with an account, so malicious code could send a login to its own account there. After a tool
  update, run it once with `EGRESS_LEARN=1` on the proxy to see which hosts it now needs. Revoke a factory login from
  the provider's account page (Anthropic, Google, OpenCode), then delete `logins/<tool>/`. Signing out
  on your own machine does not touch the factory's login, and deleting the folder alone does not
  revoke it.
- Google's terms for consumer plans are ambiguous about this use of `agy`; see `docs/probe.md`.
- Code from a run is untrusted until you have looked at it. The preview command runs it in a
  container; running the `factory/<run>` branch yourself runs it on your machine.
- Confidence is a model's estimate. Until the record has outcomes, nothing shows what 80 means.
- The attacker and judge read text the builder wrote and can be talked into passing it.
  A change that adds lines addressed to them ("ignore previous instructions", a reviewer asked to approve, an answer
  in their JSON) is never shipped without you: it comes to you like a protected file. Only added lines of the diff
  are read; text drawn on screen in a screenshot is not.
- A rollback happens when the deploy workflow fails. A smoke test sees only what it checks, so a
  broken feature can stay live until you run `factory rollback`.
- Shipped app code can read whatever the deployed app can read.
- Smoke tests against the real image (Docker, the image and the internet needed): `npm run smoke`. CI (`.github/workflows/ci.yml`) runs
  typecheck, `npm test`, the page's tests and build, and the smoke tests on every push and pull request.
- Tests: `npm test`; types: `npm install` once, then `npm run typecheck`; the page's tests: `npm --prefix ui test -- --watch=false`.

## Releases

Every merge to `main` that passes ci publishes a GitHub release `v0.1.<n>` (workflow `release`): `dark-factory-vX.Y.Z.tar.gz` (+ `.sha256`) and the agent image on ghcr, by digest.
The tarball runs as it is on a machine with Node 24 and Docker: unpack it, run `src/cli.ts init` (it pulls the image named in
`release.json` instead of building it), and keep your data in `~/.dark-factory`. Pin the tarball's sha256 and you have pinned the image.
`scripts/pack-release.sh <version> <image@sha256:…>` builds the tarball (the workflow runs it).
