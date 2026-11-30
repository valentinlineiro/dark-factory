#!/usr/bin/env bash
# Builds dark-factory:latest with this machine's agent CLIs.
set -euo pipefail
cd "$(dirname "$0")/../image"
mkdir -p bin
for tool in claude agy opencode; do
  cp -f "$(readlink -f "$(command -v "$tool")")" "bin/$tool"
done
docker build -t dark-factory:latest .
