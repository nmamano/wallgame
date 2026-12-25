#!/bin/sh
# From a clean checkout to a native project that holds the web files:
#   sh mobile/test/build-web.sh android|ios
set -eu
cd "$(dirname "$0")/../.."
bun install --ci
(cd frontend && bun install --ci && bun run build)
cd mobile
bun install --ci
bun run cap sync "$1"
