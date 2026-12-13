#!/usr/bin/env bash
# Verifies the candidate artifact and unpacks it into an EMPTY directory. Never deletes anything.
# Env: ARTIFACT_DIR, SITE_DIR (both absolute); optional EXPECTED_TAR_SHA256, EXPECTED_MANIFEST_SHA256.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

fail() {
  echo "unpack: $*" >&2
  exit 1
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

: "${ARTIFACT_DIR:?ARTIFACT_DIR is required}"
: "${SITE_DIR:?SITE_DIR is required}"
case "$ARTIFACT_DIR" in /*) ;; *) fail "ARTIFACT_DIR must be absolute" ;; esac
case "$SITE_DIR" in /*) ;; *) fail "SITE_DIR must be absolute" ;; esac

tar_file="$ARTIFACT_DIR/site.tar"
manifest_file="$ARTIFACT_DIR/manifest.sha256"
sums_file="$ARTIFACT_DIR/site.tar.sha256"
for f in "$tar_file" "$manifest_file" "$sums_file"; do
  if [ ! -f "$f" ] || [ -L "$f" ]; then fail "missing or non-regular artifact file: $f"; fi
done

actual_tar="$(sha256 "$tar_file")"
recorded_tar="$(cut -d' ' -f1 "$sums_file")"
[ "$actual_tar" = "$recorded_tar" ] || fail "site.tar does not match site.tar.sha256"
if [ -n "${EXPECTED_TAR_SHA256:-}" ] && [ "$actual_tar" != "$EXPECTED_TAR_SHA256" ]; then
  fail "site.tar differs from the hash published by the package job"
fi
if [ -n "${EXPECTED_MANIFEST_SHA256:-}" ] && [ "$(sha256 "$manifest_file")" != "$EXPECTED_MANIFEST_SHA256" ]; then
  fail "manifest differs from the hash published by the package job"
fi

if [ -e "$SITE_DIR" ] || [ -L "$SITE_DIR" ]; then
  if [ ! -d "$SITE_DIR" ] || [ -L "$SITE_DIR" ]; then fail "SITE_DIR is not a real directory"; fi
  if [ -n "$(ls -A "$SITE_DIR")" ]; then fail "SITE_DIR must be empty"; fi
fi
mkdir -p "$SITE_DIR"
tar -xf "$tar_file" -C "$SITE_DIR" --no-same-owner
node "$here/verify.cjs" "$SITE_DIR" "$manifest_file"
