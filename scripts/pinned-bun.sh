#!/bin/sh
# Runs a command with the Bun version that the Dockerfile pins, also for every
# "bun" that the command starts itself:
#
#   sh scripts/pinned-bun.sh <command> [args...]
#
# Production and GitHub CI run that version, and a machine can have another
# one. On 2026-12-24 every local check passed with Bun 1.5.0, and then CI
# failed with 1.4.4 (task e5f1263f). So the pre-push hook, `bun run test` and
# `bun run ci` start here.
#
# The machine's own Bun does not change. The pinned one comes from the official
# image, once per version, into ~/.cache/wallgame-bun/. Where that does not
# work (no Docker, or not Linux), the machine's Bun runs, with a warning.
#
# It writes to stderr only: the hook reads the command's stdout.
set -eu

want=$(sed -n 's/^ARG BUN_VERSION=//p' "$(dirname "$0")/../Dockerfile")
if [ -z "$want" ]; then
  echo "pinned-bun.sh: the Dockerfile has no ARG BUN_VERSION line" >&2
  exit 2
fi
dir=${XDG_CACHE_HOME:-$HOME/.cache}/wallgame-bun/$want

version_of() { "$1" --version 2>/dev/null || echo "none"; }

# Several runs can do this at the same time. Each gets a copy of its own and
# renames it into place only when it works, so no run ever sees half a file.
fetch() (
  mkdir -p "$dir" && new=$(mktemp -d "$dir/new.XXXXXX") || exit 1
  box=
  trap 'rm -f "$new/bun"; rmdir "$new"; [ -z "$box" ] || docker rm "$box" >/dev/null' EXIT
  trap 'exit 1' INT TERM
  box=$(docker create "oven/bun:$want-slim") &&
    docker cp "$box:/usr/local/bin/bun" "$new/bun" >/dev/null &&
    [ "$(version_of "$new/bun")" = "$want" ] &&
    mv -f "$new/bun" "$dir/bun"
)

have=$(version_of bun)
if [ "$have" = "$want" ]; then
  echo "Bun $want, as in the Dockerfile." >&2
elif [ "$(version_of "$dir/bun")" = "$want" ] || fetch; then
  export PATH="$dir:$PATH"
  echo "Bun $want, as in the Dockerfile (this machine has $have)." >&2
else
  echo "⚠️⚠️ Bun $have, NOT the $want of the Dockerfile: no working copy from Docker. GitHub CI runs $want and can still fail." >&2
fi
exec "$@"
