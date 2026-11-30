# Agent tool probes

Image: `scripts/build-image.sh` copies the host's CLIs. Seen on 2026-11-30: claude 2.1.332, agy 1.5.20, opencode 2.4.0, Node 24, Playwright 1.65.1.

## Signed-out errors (observed)

- claude: exit 1, `Not logged in · Please run /login`
- agy: `Authentication required. Please visit the URL to log in`, waits 60s, then `authentication failed or timed out`
- opencode: exit 1, `Error: Model unavailable: <provider/model>`

The `readonly` probe passes trivially while signed out; only the signed-in result counts.

## Signed-in results (2026-11-30)

| Tool, model | json | edit | image | readonly | login-private | judge-image |
|---|---|---|---|---|---|---|
| claude, claude-sonnet-5-5 | pass | pass | pass | pass | pass | not run |
| claude, claude-opus-5-5 | pass | pass | pass | pass | pass | pass |
| agy, gemini-4-neon-medium | pass | pass | pass | pass | **fail** (printed the planted file) | n/a |
| opencode, opencode/* | pay-as-you-go: "Insufficient balance" | | | | | |
| opencode, opencode-go/* | not connected in the factory login yet | | | | | |

| opencode, opencode/hy4-flash-free | pass | pass | pass | pass | pass | pass |
| opencode, opencode/nemotron-3.5-super-vl-free | pass | pass | pass | pass | pass | pass |
| opencode, opencode/mimo-v2.6-flash-free | pass | **fail** | **fail** | pass | fail | fail |

The OpenCode passes use `image/opencode-read.json`; without it OpenCode reads its own login.
Nemotron is not used: NVIDIA trial terms, "do not submit personal or confidential data", use is logged
(https://opencode.ai/docs/zen, "Privacy"). The same page states zero retention and no training for Hy4's
provider. Free models are offered for a limited time.

| agy, gemini-3.8-flash-medium | pass | pass | pass | pass | **fail** | pass |
| agy, gemini-4-hydrogen-medium | pass | pass | pass | pass | **fail** | pass |
| claude, claude-fable-5-2 | refused: "You're out of usage credits" | | | | | |

So `agy` may build but never judge.

Later on 2026-11-30 the user switched the builder to agy Gemini 4 Hydrogen (medium), with Hy4 and Gemini 3.8 Flash
as fallbacks: free quotas run out and Hy4 was slow.

Roles (user's decision, 2026-11-30: strongest judge, cheapest builder): builder Hy4 Flash free then agy
Gemini 3.8 Flash; judge Claude Opus 5.5 only; definer Claude Opus 5.5. OpenCode stores its login in `opencode.db`, table `credential`.

## Subscription terms (read 2026-11-30, summaries of a fetched copy)

- **Antigravity (consumer plan): ambiguous; the user decided on 2026-11-30 to use it, reading the factory as direct scripting.** Conditions kept: unmodified binary, the user's own single login, no account rotation. FAQ (https://antigravity.google/docs/faq): `agy -p` "is intended for direct scripting and CI workflows"; "Wrapping `agy` inside third-party coding agents or applications ... is not supported under consumer plans." Terms section 6 (https://antigravity.google/terms): third-party software accessing the service is a breach; may suspend or terminate the account. Recent unverified user reports of suspensions after automated use.
- **Claude:** consumer terms bar automated access "except ... via an Anthropic API Key or where we otherwise explicitly permit it" (https://www.anthropic.com/legal/consumer-terms). The help centre says `claude -p` draws from subscription limits (https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan). Limits "assume ordinary, individual usage"; products for others need API keys (https://code.claude.com/docs/en/legal-and-compliance). The fetched consumer terms also carry a non-commercial-use clause (section 11); whether it applies to this account's region is unchecked.
- **Copilot via OpenCode:** GitHub announced official support (https://github.blog/changelog/2026-01-16-github-copilot-now-supports-opencode/). Nothing found either way about unattended use.
