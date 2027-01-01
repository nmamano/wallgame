#!/usr/bin/env bash
# One day of lab games for the daily videos (board task 6ce83035): plays them
# on the 4090 with generate-lab-day.ts and copies the finished day folder to
# this box, where the daily ranking reads it (11:35 UTC).
#
#   scripts/lab-games/daily-lab.sh <ssh target of the 4090 WSL> [--catch-up]
#
# The target is an argument because this repository is public; it is in
# ops-private/wallgamer-agent-notes.md. A user timer on auntie-2 runs this at
# 09:00 UTC (ops-private/wallgame-lab-games.md).
#
# --catch-up is for a second timer that fires when the user manager starts
# (after a reboot, task babf9fc0): it makes today's day only when the 09:00
# run should have made it and did not finish. That is: between 09:00 and
# 11:15 UTC, no DONE, and no .FAILED except one left by a stopped run. In any
# other case it exits 0 and writes nothing.
#
# The 4090 runs the generator bundle from ~/nil/wallgame-lab-kit (one file,
# built by `bun build`, with KIT_COMMIT beside it) through ~/nil/infra/bin/
# desktop-run, which caps CPU and memory and runs at nice 19.
#
# It waits its turn on the desktop and never pushes in:
# - it starts only when desktop-status allows a job (not WAIT) and the live
#   bot has no game open (bot-open-games prints exactly 0): the lab engines
#   share the GPU with the live bots and slow their moves while they run; the
#   job looks again on the 4090 just before it plays;
# - it never starts a job between 10:05 and 10:50 UTC (the backup mirror owns
#   10:15-10:50, and a day takes about 7 minutes), nor after 11:15; the job
#   itself can look for open bot games for 5 more minutes before it plays;
# - when a bot game stays open for those 5 minutes, the job ends with 75 and
#   has not played: it looks for a slot again, under the same limits
#   (2027-01-01: this ended the day at 09:32, and it had no lab games);
# - desktop-run keeps its place in the line until the pause or until 11:15, an
#   hour at most; with no room by then it looks for a slot again (2026-12-26:
#   one wait of 10 minutes was too short, and the day had no lab games);
# - it stops waiting for a job at 11:30 or after 40 minutes.
# Only those two answers of "not now" (75 from desktop-run or from the job) are
# tried again. A job that failed in any other way ends the day.
# What keeps the ranking from reading a half-made day is the hand-off: the
# copy lands in a fresh folder and takes the day's name in one rename, and the
# ranking reads only a day folder with DONE in it.
#
# Every failure writes ~/nil/wallgame-lab/<day>.FAILED with the reason and
# exits 1, and so does a stop by SIGTERM, SIGINT or SIGHUP (a shutdown); that
# reason starts with "stopped by", which is how --catch-up tells a run that was
# stopped from one that finished with a failure.
set -eEuo pipefail

host="${1:?usage: daily-lab.sh <ssh target of the 4090 WSL> [--catch-up]}"
mode="${2:-daily}"
case "$mode" in daily | --catch-up) ;; *) echo "unknown option $mode" >&2; exit 64 ;; esac
day=$(date -u +%F)
root="$HOME/nil/wallgame-lab"
kit=/home/nilo/nil/wallgame-lab-kit
config=/home/nilo/nil/wallgame/official-custom-bot-client/transformer.prod.config.json
# The day's mix: change it here, from the PASS rate of each pairing in the
# daily ranking. A pairing is botA:botB:games[:random][:WxH] (8x8 when it
# names no size). Wall Game PM, 2026-12-10, after GSW ranked a board-size
# test: Normal v Normal on 6x6 gave 3 usable games of 8, against 2 of 18
# for Normal v Normal Random Start on 8x8 (12-08..12-10); Classic and 12x10
# gave none. 24 games, the video pairings first, so a late start loses only
# measurement games: 10 Normal v Normal 6x6, 10 Normal v Normal Random Start
# 8x8, 2 Superhuman v Superhuman Random Start 8x8, 2 Superhuman v Normal 8x8.
# Wall Game PM, 2026-12-16: twins (C84) blocked the picks, so more games bring
# more story families: PASS 12-12..12-16 was 7/50 Normal v Normal 6x6, 10/50
# Normal v Normal Random Start 8x8, 1/10 Superhuman v Normal, 0/10 Superhuman
# v Superhuman. 54 games: 25 + 25 of the two Normal pairings, 2 + 2 of the
# Superhuman ones. The 4090 played 24 games in 47 s on 12-16; the ranking
# costs about 70 s and 3 model calls per game (GSW, 2026-12-16).
# Wall Game PM, 2026-12-19, after 3 days of 54 games (GSW): PASS was 10/75
# Normal v Normal 6x6 against 17/75 Normal v Normal Random Start 8x8, so the
# split is 15 + 35; the 2 + 2 Superhuman games stay as measurement games.
# Wall Game PM, 2026-12-21: 10 + 40, as Normal v Normal Random Start 8x8 had
# 13 of 187 wall duels and 3 of 3 long walk-backs against 2 of 119 and 0 on
# 6x6 (GSW, lab games 12-10..12-21); the Superhuman games stay.
# Wall Game PM, 2026-12-26: 10 + 42, no Superhuman v Superhuman: its 18 games
# of 12-17..12-25 gave 4 PASS, all with a long quiet run and no lead change.
# Normal v Normal had PASS 18/145 on 6x6 and 74/305 on Random Start 8x8; 6x6
# stays for its different look. The 2 Superhuman v Normal games stay as an
# alarm: Superhuman must win them.
pairings=dw-easy:dw-easy:10:6x6,dw-easy:dw-easy:42:random,dw-transformer:dw-easy:2

mkdir -p "$root"
part=""
fail() {
  trap - ERR
  echo "$(date -u +%FT%TZ) $*" | tee "$root/$day.FAILED" >&2
  # A copy that stopped half-way: its folder is this run's own mktemp folder.
  if [ -n "$part" ] && [ -d "$part" ]; then
    rm -r -- "$part"
  fi
  exit 1
}
trap 'fail "command failed at line $LINENO"' ERR
for signal in TERM INT HUP; do
  # shellcheck disable=SC2064 # the signal name is fixed when the trap is set
  trap "fail 'stopped by SIG$signal'" "$signal"
done
remote() { ssh -o BatchMode=yes -o ConnectTimeout=20 "$host" "$@"; }
minute_of_day() { echo $((10#$(date -u +%H) * 60 + 10#$(date -u +%M))); }

[ -e "$root/$day/DONE" ] && { echo "$day is already done"; exit 0; }
# One run at a time: the daily run and a catch-up run after a boot near
# 09:00 must not both start a job for the same day. The lock goes with the
# process.
exec 9>"$root/.daily-lab.lock"
flock -n 9 || { echo "another lab run is working; this one stops"; exit 0; }
if [ "$mode" = --catch-up ]; then
  now=$(minute_of_day)
  if ((now < 9 * 60 || now >= 11 * 60 + 15)); then
    echo "catch-up: $(date -u +%T) UTC is outside 09:00-11:15; nothing to do"
    exit 0
  fi
  if [ -e "$root/$day.FAILED" ] && ! grep -q ' stopped by SIG' "$root/$day.FAILED"; then
    echo "catch-up: today's run finished with a failure; not run again"
    exit 0
  fi
  echo "catch-up: making $day"
fi
[ -e "$root/$day" ] && fail "$root/$day exists without DONE; look at it first"

# A rerun after a failed copy: the 4090 already holds the whole day.
if remote test -e "nil/wallgame-lab/$day/DONE"; then
  echo "$day is already made on the 4090; copying it"
else
  # The 4090 job of a run that was stopped here (a reboot) can still be
  # running there: follow it rather than start a second one on the same day
  # folder. An unanswered query reads as "none", and the gated start follows.
  job=$({ remote "systemctl --user list-units 'job-*-lab-games.service' --state=active --no-legend --plain" || true; } |
    sed -n 's/^job-\([^ ]*\)\.service.*/\1/p' | head -n 1)
  if [ -n "$job" ] && remote grep -q -e "--day $day" "jobs/$job/cmd"; then
    echo "following $job, already running on the 4090"
  else
    job=""
  fi
  # A bot game can open while the job is in the line, so the job looks again on
  # the 4090 before it plays: at most 5 minutes, then it ends with 75. The
  # generator never ends with 75 (only 0, 1 or a signal's code), so 75 always
  # means that nothing was played and there is no day folder.
  # shellcheck disable=SC2016
  no_open_game='for _ in $(seq 30); do [ "$(/home/nilo/bin/bot-open-games)" = 0 ] && exec "$@"; sleep 10; done; echo "a bot game stayed open for 5 minutes"; exit 75'
  while :; do
    if [ -z "$job" ]; then
      # Wait for a slot (budget, no open bot game, not in the backup window),
      # then in desktop-run's line. All the limits use this one look at the
      # clock.
      now=$(minute_of_day)
      ((now < 11 * 60 + 15)) || fail "no slot before 11:15 UTC (budget, room in the line or open bot games)"
      if ((now >= 10 * 60 + 5 && now < 10 * 60 + 50)); then
        sleep 300
        continue
      fi
      budget=$("$HOME/nil/infra/bin/desktop-status" 2>/dev/null | grep '^budget=' || true)
      open=$(remote /home/nilo/bin/bot-open-games 2>/dev/null || true)
      if [ -z "$budget" ] || [[ "$budget" == budget=WAIT* ]] || [ "$open" != 0 ]; then
        echo "$(date -u +%T) waiting: ${budget:-no budget answer}, open bot games: ${open:-?}"
        sleep 300
        continue
      fi
      limit=$((now < 10 * 60 + 5 ? 10 * 60 + 5 : 11 * 60 + 15))
      wait=$((limit - now - 1 < 60 ? limit - now - 1 : 60))
      commit=$(remote cat "$kit/KIT_COMMIT" | cut -c1-40)
      code=0
      started=$("$HOME/nil/infra/bin/desktop-run" --wait "$wait" lab-games 6 4G -- \
        bash -c "$no_open_game" lab \
        /home/nilo/.bun/bin/bun "$kit/generate-lab-day.js" \
        --config "$config" --pairings "$pairings" --day "$day" --kit-commit "$commit") || code=$?
      if ((code == 75)); then
        echo "$(date -u +%T) no room on the 4090 in $wait minutes"
        sleep 30
        continue
      fi
      # Only 75 is a clean "no room"; after any other code the job may run.
      ((code == 0)) || fail "desktop-run failed with code $code: $started"
      job=$(printf '%s\n' "$started" | sed -n 's/^started job-//p')
      [ -n "$job" ] || fail "desktop-run did not start the job: $started"
      echo "$(date -u +%T) started $job (kit $commit)"
    fi

    # A day takes about 7 minutes; wait at most 40, and not past 11:30.
    meta=""
    for _ in $(seq 1 80); do
      meta=$(remote cat "jobs/$job/meta" 2>/dev/null || true)
      case "$meta" in *exit=*) break ;; esac
      (($(minute_of_day) < 11 * 60 + 30)) || break
      sleep 30
    done
    case "$meta" in
      *exit=0) break ;;
      *exit=75)
        echo "$(date -u +%T) $job did not play: a bot game stayed open for 5 minutes"
        job=""
        ;;
      *exit=*) fail "job $job failed: $(printf '%s' "$meta" | grep -o 'exit=[0-9]*')" ;;
      *) fail "job $job still running at $(date -u +%T) UTC; it may still finish on the 4090" ;;
    esac
  done
  remote test -e "nil/wallgame-lab/$day/DONE" || fail "job $job ended with no DONE"
fi

# Whole or not at all: a fresh folder, then one rename to the day's name.
part=$(mktemp -d "$root/.$day.XXXXXX")
rsync -a "$host:nil/wallgame-lab/$day/" "$part/"
chmod 755 "$part"
mv "$part" "$root/$day"
part=""
rm -f "$root/$day.FAILED"
# DONE's first "games" is the day's count (the pairings below it have theirs).
summary=$(grep -m1 -o '"games": [0-9]*' "$root/$day/DONE")
peak=$(grep -m1 -o '"memoryPeakBytes": [0-9a-z]*' "$root/$day/DONE" || true)
stopped=$(grep -m1 -o '"stoppedEarly": "[^"]*"' "$root/$day/DONE" || true)
echo "$day: $summary, ${peak:-no memory peak}${stopped:+, $stopped} copied to $root/$day"
