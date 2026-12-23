#!/usr/bin/env bash
# Packs a release: scripts/pack-release.sh <version> <image-ref> [outdir]
# The tarball runs as it is on a machine with Node 24 and Docker (no npm install: the factory has no runtime dependencies).
# src/ in it is JavaScript, compiled by scripts/compile.ts: Node would otherwise strip the types again on every start (~70 ms).
# release.json inside it names the agent image by digest, so pinning the tarball's sha256 pins the image too.
set -euo pipefail
version=${1:?version, e.g. v1.0.0}; image=${2:?image ref by digest}; out=${3:-dist}
[[ $image == *@sha256:* ]] || { echo "image must be a digest reference (name@sha256:...)" >&2; exit 1; }
cd "$(dirname "$0")/.."
[ -f ui/dist/browser/index.html ] || { echo "build the UI first: (cd ui && npm ci && npm run build)" >&2; exit 1; }
name=dark-factory-$version; stage=$(mktemp -d)
mkdir -p "$stage/$name/ui/dist" "$out"
node --disable-warning=ExperimentalWarning scripts/compile.ts "$stage/$name/src"
cp -r prompts settings package.json README.md "$stage/$name/"
mkdir "$stage/$name/image" && git ls-files image | sed 's|^image/||' | (cd image && xargs -I{} cp --parents {} "$stage/$name/image/")
cp -r ui/dist/browser "$stage/$name/ui/dist/browser"
printf '{"version":"%s","image":"%s","repo":"%s"}\n' "$version" "$image" "${GITHUB_REPOSITORY:-}" > "$stage/$name/release.json"
tar -C "$stage" -czf "$out/$name.tar.gz" "$name"
(cd "$out" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256")
rm -rf "$stage"
echo "$out/$name.tar.gz"
