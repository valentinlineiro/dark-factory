# dark-factory

Give it one goal for a web app in a git repository. You approve what "done" means once; it builds and
checks unattended until there is a preview or a specific question. Nothing is pushed or deployed.

Design: `docs/superpowers/specs/`. Tool facts and subscription terms: `docs/probe.md`.

## Setup

    scripts/build-image.sh          # again after an agent CLI updates
    scripts/login.sh claude         # in a real terminal
    scripts/login.sh agy            # quit once signed in
    scripts/login.sh opencode       # choose GitHub Copilot
    scripts/probe.sh <tool> <model>

Which tool and model each role uses, and the limits: `settings/tools.json`.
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
  (for example an npm package the builder installs) could steal it. Revoke a login by signing the
  tool out (`claude auth logout`, `opencode auth logout`) or from the provider's account page,
  then delete `logins/<tool>/`.
- Google's terms for consumer plans are ambiguous about this use of `agy`; see `docs/probe.md`.
- Code from a run is untrusted until you have looked at it, including when you serve the preview:
  that command runs it on your machine.
- Tests: `npm test`.
