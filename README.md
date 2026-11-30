# dark-factory

Give it one goal for a web app in a git repository. You approve what "done" means once; it builds and
checks unattended until there is a preview or a specific question. Nothing is pushed or deployed.

Design: `docs/superpowers/specs/`. Tool facts and subscription terms: `docs/probe.md`.

## Setup

    scripts/build-image.sh          # again after an agent CLI updates
    scripts/login.sh claude         # in a real terminal
    scripts/login.sh agy            # quit once signed in
    scripts/login.sh opencode       # your OpenCode account
    scripts/probe.sh <tool> <model>

Which tool and model each role uses, and the limits: `settings/tools.json`. Only list a tool as judge
once it passes every probe, including `login-private` and `judge-image`.
Each target repository needs `projects/<folder name>.json` (see `projects/piano-coach.json`).

## Use

    src/cli.ts new <repo> "<goal>"
    src/cli.ts approve <run>
    src/cli.ts run <run>
    src/cli.ts answer <run> "<text>" [--add-runs N] [--add-hours H] [--rule ID=pass|fail] [--redefine]
    src/cli.ts verdict <run> yes|no

`npm link` makes these available as `factory`. Everything about a run is in `runs/<id>/`.

## Known limits

- Agent containers have open network access while holding that tool's login, so malicious code
  (for example an npm package the builder installs) could steal it. Revoke a factory login from
  the provider's account page (Anthropic, Google, OpenCode), then delete `logins/<tool>/`. Signing out
  on your own machine does not touch the factory's login, and deleting the folder alone does not
  revoke it.
- Google's terms for consumer plans are ambiguous about this use of `agy`; see `docs/probe.md`.
- Code from a run is untrusted until you have looked at it. The preview command runs it in a
  container; running the `factory/<run>` branch yourself runs it on your machine.
- Tests: `npm test`.
