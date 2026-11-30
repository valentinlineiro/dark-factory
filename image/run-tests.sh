#!/usr/bin/env bash
# Runs the frozen tests against the app on localhost. Tests save screenshots into $SHOTS.
set -uo pipefail
node -e '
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
for project in ipad phone; do
  mkdir -p "/results/shots/$project"
  SHOTS="/results/shots/$project" PLAYWRIGHT_JSON_OUTPUT_NAME="/results/report-$project.json" \
    playwright test --project="$project" --reporter=list,json --output="/tmp/e2e/out-$project"
done
exit 0
