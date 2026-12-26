#!/usr/bin/env bash
# Copy the game-video renderer to the 4090 render box (board task e8d26610).
#
# Nil, 2026-10-25: all video renders run on the 4090. The box keeps a small
# render kit, not a checkout: the renderer and every module it imports
# (render-kit.mjs lists them, shared/domain too), the stage, the sounds it
# mixes, the overlay clips it shows, and playwright-core with its Chromium.
# The kit mirrors the repo's paths, so the renderer finds its assets exactly
# as it does in a checkout.
#
# The target is an argument because this repository is public; it is in
# ops-private/wallgamer-agent-notes.md.
#
# Run it after every change to the renderer or the sounds. It sets up a fresh
# box too: it installs playwright-core and Chromium when they are missing. The
# box runs Node 18 and Playwright needs 20, so everything there runs on bun.
#
# The wallz caption needs two fonts in the box's user font folder: TikTok Sans
# and Noto Color Emoji, and the eternity-later card Grandstander, all OFL,
# from github.com/google/fonts. This script does not fetch fonts; it stops if
# they are missing.
set -euo pipefail

host="${1:?usage: sync-render-kit.sh <ssh target of the 4090 WSL> [folder]}"
# Another folder is a scratch kit, for a draft with code that is not shipped.
kit="${2:-nil/wallgame-video}"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$repo"

test -d assets/meme-sounds || {
  echo "assets/meme-sounds/ is missing here; see scripts/game-video/meme-sounds.md" >&2
  exit 1
}
# Rebuilt when a sting or a time the renderer reads is missing (its --check
# owns that list): a stale stings.json copied to the 4090 left the whoosh
# with no time (2026-10-29).
bun scripts/game-video/make-stings.mjs --check ||
  bun scripts/game-video/make-stings.mjs
# The overlay clips (overlay-clips.mjs). Never made here: in a worktree or
# the release checkout it must be the link to the main checkout's folder,
# and an empty folder in its place would send no clips.
test -d assets/overlays || {
  echo "assets/overlays/ is missing here; see scripts/game-video/overlay-clips.mjs" >&2
  exit 1
}

# The code files come from the renderer's imports (render-kit.mjs), so a new
# module cannot be left out of the kit.
code="$(bun scripts/game-video/render-kit.mjs)"
mapfile -t code_files <<< "$code"

# -k sends a symlinked folder as the folder it points to. A worktree or the
# release checkout links the gitignored sound folders to the main checkout;
# -a alone sends the link itself, which the 4090 cannot follow and cannot
# write over its real folder (rsync exit 23).
rsync -a -k --relative \
  "${code_files[@]}" \
  scripts/game-video/stage.html \
  frontend/public/audio/pawn.wav \
  frontend/public/audio/wall.wav \
  frontend/public/audio/game_start.mp3 \
  frontend/public/audio/game_end.mp3 \
  frontend/public/audio/songs \
  assets/audio/pixel_game_essentials \
  assets/stings \
  assets/meme-sounds \
  assets/overlays \
  "$host:$kit/"

playwright="$(bun -e 'console.log(require("playwright-core/package.json").version)')"
ssh "$host" bash -s -- "$kit" "$playwright" <<'REMOTE'
set -euo pipefail
kit="$HOME/$1"; version="$2"; bun="$HOME/.bun/bin/bun"
cd "$kit"
test -f package.json || echo '{"name":"wallgame-video-kit","private":true,"type":"module"}' > package.json
have="$("$bun" -e 'try{console.log(require("playwright-core/package.json").version)}catch{}')"
if [ "$have" != "$version" ]; then
  "$bun" add "playwright-core@$version" > /dev/null 2>&1
  "$bun" node_modules/playwright-core/cli.js install chromium > /dev/null 2>&1
fi
fc-list : family | grep -q "TikTok Sans" || { echo "font TikTok Sans missing on the render box" >&2; exit 1; }
fc-list : family | grep -q "Noto Color Emoji" || { echo "font Noto Color Emoji missing on the render box" >&2; exit 1; }
fc-list : family | grep -q "Grandstander" || { echo "font Grandstander missing on the render box" >&2; exit 1; }
echo "render kit ready: $kit, playwright-core $version"
REMOTE
