#!/usr/bin/env bash
# One day of lab games for the daily videos (board task 6ce83035): plays them
# on the 4090 with generate-lab-day.ts and copies the finished day folder to
# this box, where the daily ranking reads it (11:35 UTC).
#
#   scripts/lab-games/daily-lab.sh <ssh target of the 4090 WSL>
#
# The target is an argument because this repository is public; it is in
# ops-private/wallgamer-agent-notes.md. A user timer on auntie-2 runs this at
# 09:00 UTC (ops-private/wallgame-lab-games.md).
#
# The 4090 runs the generator bundle from ~/nil/wallgame-lab-kit (one file,
# built by `bun build`, with KIT_COMMIT beside it) through ~/nil/infra/bin/
# desktop-run, which caps CPU and memory and runs at nice 19.
#
# It waits its turn on the desktop and never pushes in:
# - it starts only when desktop-status allows a job (not WAIT) and the live
#   bot has no game open (bot-open-games prints exactly 0): the lab engines
#   share the GPU with the live bots and slow their moves while they run;
# - it never starts between 10:05 and 10:50 UTC (the backup mirror owns
#   10:15-10:50, and a day takes about 7 minutes);
# - it gives up at 11:20 UTC, so the ranking never reads a half-made day.
# It writes ~/nil/wallgame-lab/<day>.FAILED with the reason when the day
# cannot be made, and exits 1.
set -euo pipefail

host="${1:?usage: daily-lab.sh <ssh target of the 4090 WSL>}"
day=$(date -u +%F)
root="$HOME/nil/wallgame-lab"
kit=/home/nilo/nil/wallgame-lab-kit
config=/home/nilo/nil/wallgame/official-custom-bot-client/transformer.prod.config.json
# The day's mix (Wall Game PM, 2026-12-06): change it here, from the PASS
# rate of each pairing in the daily ranking.
pairings=dw-transformer:dw-easy:10,dw-easy:dw-easy:6,dw-transformer:dw-transformer:8:random

mkdir -p "$root"
[ -e "$root/$day/DONE" ] && { echo "$day is already done"; exit 0; }

fail() {
  echo "$(date -u +%FT%TZ) $*" | tee "$root/$day.FAILED" >&2
  exit 1
}
remote() { ssh -o BatchMode=yes -o ConnectTimeout=20 "$host" "$@"; }
minute_of_day() { echo $((10#$(date -u +%H) * 60 + 10#$(date -u +%M))); }

# Wait for a slot: budget, no open bot game, and not in the backup window.
while :; do
  now=$(minute_of_day)
  ((now < 11 * 60 + 20)) || fail "no slot before 11:20 UTC (budget or open bot games)"
  if ((now >= 10 * 60 + 5 && now < 10 * 60 + 50)); then
    sleep 300
    continue
  fi
  budget=$("$HOME/nil/infra/bin/desktop-status" 2>/dev/null | grep '^budget=' || true)
  open=$(remote /home/nilo/bin/bot-open-games 2>/dev/null || true)
  if [ -n "$budget" ] && [[ "$budget" != budget=WAIT* ]] && [ "$open" = 0 ]; then
    break
  fi
  echo "$(date -u +%T) waiting: ${budget:-no budget answer}, open bot games: ${open:-?}"
  sleep 300
done

commit=$(remote cat "$kit/KIT_COMMIT" | cut -c1-40)
started=$("$HOME/nil/infra/bin/desktop-run" lab-games 6 4G -- \
  /home/nilo/.bun/bin/bun "$kit/generate-lab-day.js" \
  --config "$config" --pairings "$pairings" --day "$day" --kit-commit "$commit")
job=$(printf '%s\n' "$started" | sed -n 's/^started job-//p')
[ -n "$job" ] || fail "desktop-run did not start the job: $started"
echo "started $job (kit $commit)"

# A day takes about 7 minutes; give it 40.
for _ in $(seq 1 80); do
  meta=$(remote cat "jobs/$job/meta" 2>/dev/null || true)
  case "$meta" in *exit=*) break ;; esac
  sleep 30
done
case "$meta" in
  *exit=0*) ;;
  *exit=*) fail "job $job failed: $(printf '%s' "$meta" | grep -o 'exit=[0-9]*')" ;;
  *) fail "job $job still running after 40 minutes" ;;
esac
remote test -e "nil/wallgame-lab/$day/DONE" || fail "job $job ended with no DONE"

# Whole or not at all: the ranking reads a day folder only once DONE is in it.
# The copy lands in a fresh folder and takes the day's name in one rename.
[ -e "$root/$day" ] && fail "$root/$day exists without DONE; look at it first"
part=$(mktemp -d "$root/.$day.XXXXXX")
rsync -a "$host:nil/wallgame-lab/$day/" "$part/"
chmod 755 "$part"
mv "$part" "$root/$day"
rm -f "$root/$day.FAILED"
echo "$day: $(grep -o '"games": [0-9]*' "$root/$day/DONE") copied to $root/$day"
