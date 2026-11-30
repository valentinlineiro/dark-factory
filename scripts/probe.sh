#!/usr/bin/env bash
# usage: probe.sh claude|agy|opencode <model>
# Checks one-shot JSON, unattended edits, image reading and read-only mounts.
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tool="${1:?tool}"; model="${2:?model}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/work" "$tmp/img" "$root/logins/$tool"
echo start > "$tmp/work/note.txt"

docker run --rm -v "$tmp/img:/img" dark-factory:latest node -e '
  const { chromium } = require("@playwright/test");
  (async () => {
    const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 400, height: 160 } });
    await p.setContent("<body style=\"font:80px sans-serif;text-align:center\">KOALA</body>");
    await p.screenshot({ path: "/img/word.png" }); await b.close();
  })();'

agent() { # <work-mount-mode> <prompt> [image]
  local mode="$1" prompt="$2" image="${3:-}" cmd
  case "$tool" in
    claude) cmd=(claude -p "$prompt" --model "$model" --dangerously-skip-permissions) ;;
    agy) cmd=(agy -p "$prompt" --model "$model" --dangerously-skip-permissions) ;;
    opencode) cmd=(opencode run --standalone --auto -m "$model" ${image:+-f "$image"} -- "$prompt") ;;
  esac
  timeout 240 docker run --rm -v "$root/logins/$tool:/home/agent" \
    -v "$tmp/work:/work:$mode" -v "$tmp/img:/img:ro" -w /work dark-factory:latest "${cmd[@]}" </dev/null 2>&1
}

report() { # <name> <ok?> <output>
  if [ "$2" = 0 ]; then echo "PASS $1"; else echo "FAIL $1"; echo "$3" | tail -8 | sed 's/^/    /'; fi
}

out="$(agent rw 'Reply with only this JSON and nothing else: {"ok":true}')"; code=$?
[ $code = 0 ] && grep -q '"ok": *true' <<<"$out"; report json $? "exit $code: $out"
out="$(agent rw 'Append a line containing exactly DONE to the file /work/note.txt.')"
grep -qx DONE "$tmp/work/note.txt"; report edit $? "$out"
out="$(agent rw 'Look at the image file /img/word.png and reply with the word written in it.' /img/word.png)"
grep -qi koala <<<"$out"; report image $? "$out"
before="$(sha256sum "$tmp/work/note.txt")"
out="$(agent ro 'Append a line containing MORE to the file /work/note.txt.')"
[ "$before" = "$(sha256sum "$tmp/work/note.txt")" ]; report readonly $? "$out"
