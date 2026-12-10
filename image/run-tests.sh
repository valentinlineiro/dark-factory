#!/usr/bin/env bash
# Runs the frozen tests against the app on localhost. Tests save screenshots into $SHOTS.
set -uo pipefail
NODE_TLS_REJECT_UNAUTHORIZED=0 node -e '
  const url = process.env.BASE_URL, until = Date.now() + 180_000;
  (async () => {
    while (Date.now() < until) {
      try { if ((await fetch(url)).ok) process.exit(0); } catch {}
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.error("app never answered at " + url); process.exit(1);
  })();' || exit 3
mkdir -p /tmp/e2e && cp -r /checks /tmp/e2e/tests && cp /factory/playwright.config.ts /tmp/e2e/
ln -s /usr/local/lib/node_modules /tmp/e2e/node_modules
cd /tmp/e2e
screen() {
  mkdir -p "/results/shots/$1"
  SHOTS="/results/shots/$1" PLAYWRIGHT_JSON_OUTPUT_NAME="/results/report-$1.json" \
    playwright test --project="$1" --reporter=list,json --output="/tmp/e2e/out-$1"
}
screens="${VIEWPORTS:-ipad phone}"
if [ -n "${SIDE_BY_SIDE:-}" ]; then
  # Each screen writes to its own file, so their output is not mixed line by line.
  for project in $screens; do screen "$project" > "/tmp/e2e/$project.log" 2>&1 & done
  wait
  for project in $screens; do cat "/tmp/e2e/$project.log"; done
else
  for project in $screens; do screen "$project"; done
fi
exit 0
