#!/usr/bin/env bash
# Signs one tool in, into its own home under logins/<tool>/. Run in a real terminal.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tool="${1:?usage: login.sh claude|agy|opencode}"
case "$tool" in
  claude) cmd=(claude auth login) ;;
  agy) cmd=(agy) ;; # signs in on first interactive start; quit once signed in
  opencode) cmd=(opencode auth login --standalone) ;;
  *) echo "unknown tool: $tool" >&2; exit 2 ;;
esac
mkdir -p "$root/logins/$tool"
chmod 700 "$root/logins" "$root/logins/$tool"
exec docker run -it --rm -v "$root/logins/$tool:/home/agent" dark-factory:latest "${cmd[@]}"
