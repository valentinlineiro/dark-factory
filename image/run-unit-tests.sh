#!/usr/bin/env bash
# Runs frozen node:test files directly against /src (no browser, no HTTP server).
set -uo pipefail
mkdir -p /results
UNIT_DIR="${UNIT_TMP:-/tmp/unit}"
rm -rf "$UNIT_DIR" && mkdir -p "$UNIT_DIR"
cp -r /checks "$UNIT_DIR/tests"
mapfile -t test_files < <(find "$UNIT_DIR/tests" -type f \( -name '*.test.ts' -o -name '*.test.mts' -o -name '*.test.js' -o -name '*.test.mjs' -o -name '*.spec.ts' \) | sort)
if [ "${#test_files[@]}" -eq 0 ]; then
  echo "no unit test files found in /checks" >&2
  echo '{"specs":[],"errors":["no unit test files found"]}' > /results/report-unit.json
  exit 0
fi
export UNIT_REPORT_PATH=/results/report-unit.json
unset NODE_TEST_CONTEXT
node --test \
  --test-reporter=spec --test-reporter-destination=stdout \
  --test-reporter=/factory/unit-reporter.mjs --test-reporter-destination=stderr \
  "${test_files[@]}" || true
exit 0
