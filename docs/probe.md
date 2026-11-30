# Agent tool probes

Image: `scripts/build-image.sh` copies the host's CLIs. Seen on 2026-11-30: claude 2.1.332, agy 1.5.20, opencode 2.4.0, Node 24, Playwright 1.65.1.

## Signed-out errors (observed)

- claude: exit 1, `Not logged in · Please run /login`
- agy: `Authentication required. Please visit the URL to log in`, waits 60s, then `authentication failed or timed out`
- opencode: exit 1, `Error: Model unavailable: <provider/model>`

The `readonly` probe passes trivially while signed out; only the signed-in result counts.

## Signed-in results

Not run yet: waiting for the user to sign in.

## Subscription terms (read 2026-11-30, summaries of a fetched copy)

- **Antigravity (consumer plan): ambiguous; the user decided on 2026-11-30 to use it, reading the factory as direct scripting.** Conditions kept: unmodified binary, the user's own single login, no account rotation. FAQ (https://antigravity.google/docs/faq): `agy -p` "is intended for direct scripting and CI workflows"; "Wrapping `agy` inside third-party coding agents or applications ... is not supported under consumer plans." Terms section 6 (https://antigravity.google/terms): third-party software accessing the service is a breach; may suspend or terminate the account. Recent unverified user reports of suspensions after automated use.
- **Claude:** consumer terms bar automated access "except ... via an Anthropic API Key or where we otherwise explicitly permit it" (https://www.anthropic.com/legal/consumer-terms). The help centre says `claude -p` draws from subscription limits (https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan). Limits "assume ordinary, individual usage"; products for others need API keys (https://code.claude.com/docs/en/legal-and-compliance). The fetched consumer terms also carry a non-commercial-use clause (section 11); whether it applies to this account's region is unchecked.
- **Copilot via OpenCode:** GitHub announced official support (https://github.blog/changelog/2026-01-16-github-copilot-now-supports-opencode/). Nothing found either way about unattended use.

## To settle with the signed-in probes

- `judge` is empty in `settings/tools.json` until a tool passes `login-private`.
- OpenCode 2.4 may keep its login in `.local/share/opencode/opencode.db`, not `auth.json`; if so the
  copy-back list in `src/adapters/tools.ts` is wrong and a rotated token would be lost.
- Whether `claude` and `agy` open images named only in the prompt, and how to restrict `agy` and
  `opencode` in the read role.
