#!/bin/bash
# Wallgame bot health monitor.
#
# Polls the live bot list and alerts a Discord webhook when a bot drops off
# (crash OR websocket disconnect) or recovers, and restarts the bot client when
# it can. Run this from a machine OTHER than the one hosting the bot client:
# the whole point is to survive the failures that take the bot host down.
#
# Nothing host-specific lives in this file. Every deployment-specific value
# comes from a config file that is NOT in the repo - see the CONFIG block below
# and scripts/bot-monitor.env.example. Without a config it still runs: it just
# reports to stdout instead of Discord, and skips auto-restart.
#
# WHAT IT CHECKS, and why the third one is the one that matters:
#   A bot client can be running, with a live websocket that is happily ponging,
#   while the server's in-memory registry has no record of it - a "zombie
#   attach". Local process checks and heartbeat files both look perfectly
#   healthy in that state. Asking the PUBLIC bot listing the same question a
#   player's browser asks is the only check that sees it.
#
# It also times that check. A slow site makes the bot client's ping (every
# 15 s, with 15 s for the pong; 30 s before task 59ad2d0b) go unanswered, so
# the client drops its socket and its games wait in the reconnect grace
# (2026-10-25 and 2026-10-30: 40 drops while these checks took ~10s instead
# of ~2.6s). It alerts on the change only: slow (2 checks in a row),
# still slow after SLOW_REMIND_RUNS checks, normal again (only after a "slow").
#
# It also alarms on two events that need an agent to investigate (task
# 8a81a189): an official bot forfeiting a game (a bot never resigns by design;
# each one is the server forfeiting for it after an internal failure), and a
# bot engine process crashing. Each event is alerted once: state files beside
# STATE_FILE remember the games and the log position already reported.
#
# And on account deletions that are not finished after 24 hours, and on reported
# names of players that wait for a decision.
#
# Install as a systemd user timer: see scripts/wallgame-bot-monitor.{service,timer}
set -uo pipefail

# --- Config ------------------------------------------------------------------
# Sourced first so it can override any default below.
CONFIG_FILE="${WALLGAME_MONITOR_CONFIG:-$HOME/.wallgame-monitor.env}"
# shellcheck disable=SC1090
[ -f "$CONFIG_FILE" ] && source "$CONFIG_FILE"

# Discord webhook. Without it, alerts go to stdout (and the systemd journal).
WEBHOOK="${DISCORD_WEBHOOK_URL:-}"

# Isomux webhook that wakes an agent on each alert (URL and the file that holds
# its secret). Leave either empty to send no Isomux message.
ISOMUX_HOOK_URL="${WALLGAME_MONITOR_ISOMUX_HOOK_URL:-}"
ISOMUX_HOOK_SECRET_FILE="${WALLGAME_MONITOR_ISOMUX_HOOK_SECRET_FILE:-}"

# Public site to poll.
API_BASE="${WALLGAME_API_BASE:-https://wallgame.io}"

# ssh target hosting the bot client, and the command that restarts it. Leave
# BOT_HOST empty to disable auto-restart and alert only. The default command
# assumes a systemd USER unit, which is deliberate: `--user` needs no sudo, so
# the monitor can restart the bot over ssh without a sudoers rule.
BOT_HOST="${WALLGAME_BOT_HOST:-}"
BOT_RESTART_CMD="${WALLGAME_BOT_RESTART_CMD:-systemctl --user restart wallgame-bot}"
# The bot client's log on BOT_HOST, relative to the login directory.
BOT_LOG="${WALLGAME_BOT_LOG:-logs/bot-client-transformer.log}"
# The ssh command (without the host). Tests replace it with a local stand-in.
read -r -a BOT_SSH <<< "${WALLGAME_MONITOR_SSH:-ssh -o BatchMode=yes -o ConnectTimeout=10}"

# The read-only forfeit list: a forced-command login on the production host
# that runs one fixed query and nothing else. Leave the target empty to turn
# the forfeit alarm off. Its owner allows one call per run (every 5 minutes),
# and no retry after a failure.
FORFEITS_TARGET="${WALLGAME_FORFEITS_TARGET:-}"
FORFEITS_KEY="${WALLGAME_FORFEITS_KEY:-}"
FORFEITS_KNOWN_HOSTS="${WALLGAME_FORFEITS_KNOWN_HOSTS:-}"
read -r -a FORFEITS_SSH <<< "${WALLGAME_FORFEITS_SSH:-ssh -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15}"
# "on" when that login also has the command wallgame-stuck-deletions.
STUCK_DELETIONS="${WALLGAME_STUCK_DELETIONS:-}"
# The same for the command wallgame-name-reports.
NAME_REPORTS="${WALLGAME_NAME_REPORTS:-}"

STATE_FILE="${WALLGAME_MONITOR_STATE:-${XDG_STATE_HOME:-$HOME/.local/state}/wallgame-bot-monitor.state}"

FAIL_THRESHOLD="${WALLGAME_MONITOR_FAIL_THRESHOLD:-2}" # consecutive misses before declaring DOWN
RESTART_COOLDOWN="${WALLGAME_MONITOR_RESTART_COOLDOWN:-1800}" # seconds between restart attempts
SLOW_MS="${WALLGAME_MONITOR_SLOW_MS:-10000}" # a check slower than this is "slow"
SLOW_REMIND_RUNS="${WALLGAME_MONITOR_SLOW_REMIND_RUNS:-6}" # slow checks in a row before "still slow"

# bot id | variant | placement | display name. A bot only appears under the
# variants and placement it declares, so PuzzleBot must be queried through the
# puzzle-only listing rather than the ordinary opponent listing.
BOTS=(
  "dw-beginner|standard|opponent|Easy Bot"
  "dw-easy|standard|opponent|Normal Bot"
  "dw-transformer|standard|opponent|Superhuman Bot"
  "dw-puzzle|standard|puzzle|PuzzleBot"
  "experimental-animal-115|animal-cycle|opponent|Ruthless Bot"
)

# --- Helpers -----------------------------------------------------------------

send_discord() {
  # Discord refuses a message longer than 2000 characters.
  local msg="${1:0:1900}"
  send_isomux "$msg"
  if [ -z "$WEBHOOK" ]; then echo "[warn] no webhook; would send: $msg"; return; fi
  # jq builds the body: an alert can now quote engine output, and a quote or a
  # backslash in it must not break the JSON.
  jq -cn --arg content "$msg" '{content: $content}' |
    curl -s -m 15 -H "Content-Type: application/json" -d @- "$WEBHOOK" >/dev/null
}

# Every alert also wakes an agent through an Isomux webhook (HMAC-SHA256 over
# the body, secret in its own 0600 file), so an outage does not wait for a
# human to read Discord. Off when either value is unset.
send_isomux() {
  local msg="$1" body sig
  if [ -z "$ISOMUX_HOOK_URL" ] || [ ! -r "$ISOMUX_HOOK_SECRET_FILE" ]; then return; fi
  body="$(jq -cn --arg text "$msg" '{kind: "bot-monitor", text: $text}')"
  sig="$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$(cat "$ISOMUX_HOOK_SECRET_FILE")" -r | cut -d' ' -f1)"
  curl -s -m 15 -o /dev/null -w "[isomux hook] HTTP %{http_code}\n" \
    -H "Content-Type: application/json" -H "x-bot-monitor-event: bot-monitor" \
    -H "x-bot-monitor-signature: sha256=$sig" -d "$body" "$ISOMUX_HOOK_URL"
}

mkdir -p "$(dirname "$STATE_FILE")"

# Prior state: line 1 = up|down, line 2 = consecutive fails, line 3 = last restart
# epoch, line 4 = consecutive slow checks
prev="up"; fails=0; last_restart=0; slow_runs=0
if [ -f "$STATE_FILE" ]; then
  prev="$(sed -n 1p "$STATE_FILE")"
  fails="$(sed -n 2p "$STATE_FILE")"
  last_restart="$(sed -n 3p "$STATE_FILE")"
  slow_runs="$(sed -n 4p "$STATE_FILE")"
fi
[ -z "$prev" ] && prev="up"
[[ "$fails" =~ ^[0-9]+$ ]] || fails=0
[[ "$last_restart" =~ ^[0-9]+$ ]] || last_restart=0
[[ "$slow_runs" =~ ^[0-9]+$ ]] || slow_runs=0

now="$(date -Is)"
now_epoch="$(date +%s)"

# --- Health check ------------------------------------------------------------
# One request per distinct variant/placement pair, not per bot. `reachable`
# tracks whether the site answered at all: without it, a site outage is
# indistinguishable from every bot being dead, and we would restart a perfectly
# healthy client.

declare -A listings=()
reachable=1
check_start_ms="$(date +%s%3N)"
for entry in "${BOTS[@]}"; do
  IFS='|' read -r _ variant placement _ <<< "$entry"
  listing_key="$variant|$placement"
  if [ -z "${listings[$listing_key]+set}" ]; then
    resp="$(curl -s -m 20 "$API_BASE/api/bots?variant=$variant&randomStart=false&placement=$placement")"
    [ -z "$resp" ] && reachable=0
    listings[$listing_key]="$resp"
  fi
done
check_ms=$(( $(date +%s%3N) - check_start_ms ))
check_s="$(awk -v ms="$check_ms" 'BEGIN { printf "%.1f", ms / 1000 }')"
slow_s="$(awk -v ms="$SLOW_MS" 'BEGIN { printf "%.0f", ms / 1000 }')"

# Speed alerts. A check where the site did not answer at all leaves the slow
# count as it is: the outage alert below covers that case, and one dead check
# inside a slow spell must not read as "normal again".
#
# "Slow" needs SLOW_CONFIRM_RUNS slow checks in a row, and "fast again" goes
# out only after a "slow" did. The 2026-10-25/30 averages (8.7s, 11.8s) sit
# on both sides of the 10s limit, so alerting on single checks would flap
# slow/fast every 5 minutes and wake an agent each time.
SLOW_CONFIRM_RUNS=2
if [ "$reachable" = "1" ]; then
  if [ "$check_ms" -gt "$SLOW_MS" ]; then
    slow_runs=$((slow_runs + 1))
    if [ "$slow_runs" -eq "$SLOW_CONFIRM_RUNS" ]; then
      send_discord "🐢 **$API_BASE is slow**: ${slow_runs} bot checks in a row took more than ${slow_s}s, the last one ${check_s}s (${now}). Bot games can lose their connection while this lasts."
    elif [ "$slow_runs" -eq "$SLOW_REMIND_RUNS" ]; then
      send_discord "🐢 **$API_BASE is still slow** after ${slow_runs} checks in a row: this check took ${check_s}s (${now})."
    fi
  else
    if [ "$slow_runs" -ge "$SLOW_CONFIRM_RUNS" ]; then
      send_discord "✅ **$API_BASE is fast again** after ${slow_runs} slow checks: this check took ${check_s}s (${now})."
    fi
    slow_runs=0
  fi
fi

missing=""
if [ "$reachable" = "1" ]; then
  for entry in "${BOTS[@]}"; do
    IFS='|' read -r bot_id variant placement label <<< "$entry"
    listing_key="$variant|$placement"
    if ! printf '%s' "${listings[$listing_key]}" | grep -q "\"botId\":\"$bot_id\""; then
      missing="$missing $label"
    fi
  done
fi

state="$prev"

if [ "$reachable" = "0" ]; then
  # The site itself did not answer. Not the bot's fault, and a restart would not
  # help - so alert once and deliberately do NOT touch the bot client.
  fails=$((fails + 1))
  if [ "$prev" = "up" ] && [ "$fails" -ge "$FAIL_THRESHOLD" ]; then
    send_discord "🟠 **$API_BASE is not answering** (${now}). Cannot tell whether the bots are up. Not restarting anything - this is a site problem, not a bot problem."
    state="down"
  fi

elif [ -z "$missing" ]; then
  if [ "$prev" = "down" ]; then
    send_discord "🟢 **All wallgame bots are back online** (${now})"
  fi
  state="up"; fails=0

else
  fails=$((fails + 1))
  if [ "$fails" -ge "$FAIL_THRESHOLD" ]; then
    if [ "$prev" = "up" ]; then
      send_discord "🔴 **Wallgame bots missing from the site**:${missing} (${now})."
      state="down"
    fi

    # Recovery, cooldown-gated so a bot that cannot come back is not restarted
    # every few minutes indefinitely.
    since_restart=$(( now_epoch - last_restart ))
    if [ -n "$BOT_HOST" ] && [ "$since_restart" -ge "$RESTART_COOLDOWN" ]; then
      if "${BOT_SSH[@]}" "$BOT_HOST" "$BOT_RESTART_CMD" >/dev/null 2>&1; then
        send_discord "🔧 Restarted the bot client. The next check will confirm whether it worked."
      else
        # ssh failing usually means the bot host itself is down, which is a
        # different and worse problem than a dead bot process.
        send_discord "⚠️ **Could not reach the bot host to restart it** (${now}). The host may be down entirely. If this repeats, it needs a look."
      fi
      last_restart="$now_epoch"
    fi
  fi
fi

# --- Reads from the production host -----------------------------------------------
READ_FAIL_WARN_RUNS=12 # failed reads in a row (1 hour at 5 min) before a warning

# One read of a forced command. Prints its lines, the header first.
read_production() { # command, header
  local out
  out="$(timeout 40 "${FORFEITS_SSH[@]}" -i "$FORFEITS_KEY" \
    -o "UserKnownHostsFile=$FORFEITS_KNOWN_HOSTS" \
    "$FORFEITS_TARGET" "$1" 2>/dev/null)" || return 1
  [ "$(head -n 1 <<< "$out")" = "$2" ] || return 1
  printf '%s\n' "$out"
}

# A single failed read is normal on a slow host, and what happened in that time
# is not lost: the next good read still shows it. So warn only when reads have
# failed for READ_FAIL_WARN_RUNS runs in a row, once.
# The file holds: failed runs in a row, 1 if the warning went out, the epoch of
# the first failure. An empty file is from before the count existed, when the
# warning went out on the first failure.
note_failed_read() { # file, what is read, what is alerted late
  local failed=0 warned=1 since="$now_epoch" mins
  if [ -s "$1" ]; then
    read -r failed warned since < "$1"
  elif [ ! -f "$1" ]; then
    warned=0
  fi
  [[ "$failed" =~ ^[0-9]+$ ]] || failed=0
  [[ "$since" =~ ^[0-9]+$ ]] || since="$now_epoch"
  failed=$((failed + 1))
  if [ "$warned" != "1" ] && [ "$failed" -ge "$READ_FAIL_WARN_RUNS" ]; then
    mins=$(( (now_epoch - since) / 60 + 5 ))
    send_discord "⚠️ **Cannot read $2** for ${failed} checks in a row (about ${mins} minutes, ${now}). $3 in this time is alerted only when a read works again."
    warned=1
  fi
  echo "$failed $warned $since" > "$1"
}

# The recovery line only answers a warning; a short failure sends nothing.
note_good_read() { # file, what is read
  [ -f "$1" ] || return 0
  local was_warned=1
  [ -s "$1" ] && read -r _ was_warned _ < "$1"
  rm -f "$1"
  [ "$was_warned" = "1" ] && send_discord "✅ **$2 can be read again** (${now})."
  return 0
}

# --- Bot forfeits ---------------------------------------------------------------
# The production database records why the server forfeited each bot game
# (game_details.bot_resign_cause). The forced-command login returns the 50
# newest of those games, puzzles included, '|'-separated under a fixed header.
FORFEITS_FILE="$STATE_FILE.forfeits"
FORFEITS_FAILING_FILE="$STATE_FILE.forfeits-failing"
FORFEITS_HEADER="game_id|started_at|bot_id|bot_resign_cause|puzzle_id|moves_count"
FORFEITS_BURST=3 # more new forfeits than this in one tick go out as one alert

# The display name of each bot id. A forfeit burst names up to 50 games, so
# the lookup starts no process per game.
declare -A BOT_LABELS=()
for entry in "${BOTS[@]}"; do
  IFS='|' read -r bot_id _ _ label <<< "$entry"
  BOT_LABELS[$bot_id]="$label"
done

check_forfeits() {
  [ -n "$FORFEITS_TARGET" ] || return
  local out first_run=0 id started bot cause puzzle moves where label seen_id
  if ! out="$(read_production wallgame-bot-forfeits "$FORFEITS_HEADER")"; then
    note_failed_read "$FORFEITS_FAILING_FILE" "the bot forfeit list" "A bot forfeit"
    return
  fi
  note_good_read "$FORFEITS_FAILING_FILE" "The bot forfeit list"

  # The first run only learns what is already there: an alert per forfeit of
  # the list would be history, not news. The file is made here, whatever the
  # list holds, so an empty first list still ends the first run.
  [ -f "$FORFEITS_FILE" ] || first_run=1
  touch "$FORFEITS_FILE"
  # The ids seen before, read once: the list holds 50 games every run.
  local -A seen=()
  while IFS= read -r seen_id; do
    [ -n "$seen_id" ] && seen[$seen_id]=1
  done < "$FORFEITS_FILE"
  local -a singles=() lines=()
  while IFS='|' read -r id started bot cause puzzle moves; do
    [ -n "$id" ] || continue
    [ -n "${seen[$id]+set}" ] && continue
    seen[$id]=1
    echo "$id" >> "$FORFEITS_FILE"
    [ "$first_run" = "1" ] && continue
    where="$API_BASE/game/$id"
    [ -n "$puzzle" ] && where="$where (puzzle $puzzle)"
    # A "clientId:botId" shows the bot's display name; any other bot its id.
    label="$bot"
    [ -n "${bot#*:}" ] && label="${BOT_LABELS[${bot#*:}]:-$bot}"
    singles+=("🏳️ **$label forfeited a game**: $where. Cause: \`$cause\`, $moves moves, started $started (seen ${now}). Bots do not resign by design, so an internal failure ended this game: investigate it.")
    lines+=("- $label: $where \`$cause\`")
  done <<< "$(tail -n +2 <<< "$out")"

  # A bot-client drop or an engine crash forfeits many games in one tick. One
  # alert per game would then run into Discord's webhook rate limit, and a
  # refused send is lost for good (its id is already recorded). So more than
  # FORFEITS_BURST new games go out as ONE alert that lists them.
  local msg line shown=0
  if [ "${#singles[@]}" -gt "$FORFEITS_BURST" ]; then
    msg="🏳️ **${#singles[@]} bot games were forfeited** since the last check (seen ${now}). Many at once usually means one cause, such as a bot-client drop or an engine crash. Bots do not resign by design: investigate."
    for line in "${lines[@]}"; do
      [ $(( ${#msg} + ${#line} )) -gt 1700 ] && break
      msg="$msg"$'\n'"$line"
      shown=$((shown + 1))
    done
    if [ "$shown" -lt "${#lines[@]}" ]; then
      msg="$msg"$'\n'"- and $(( ${#lines[@]} - shown )) more: game_details.bot_resign_cause has them all."
    fi
    send_discord "$msg"
  else
    for msg in "${singles[@]}"; do send_discord "$msg"; done
  fi
  # The list holds 50 games; 500 ids is far more than can return.
  tail -n 500 "$FORFEITS_FILE" > "$FORFEITS_FILE.tmp" && mv "$FORFEITS_FILE.tmp" "$FORFEITS_FILE"
}

# --- Stuck account deletions --------------------------------------------------------
# When a player deletes the account, the server also deletes the login at Kinde,
# our sign-in service, and tries again every 10 minutes (server/account-deletion.ts).
# After 24 hours a person must look: the player's email address is still there.
# The database answers also when that retry itself is dead. No player data here:
# an alert also goes to Discord.
DELETIONS_FILE="$STATE_FILE.deletions"
DELETIONS_FAILING_FILE="$STATE_FILE.deletions-failing"

check_deletions() {
  [ -n "$FORFEITS_TARGET" ] && [ "$STUCK_DELETIONS" = "on" ] || return
  local out stuck oldest last=0
  out="$(read_production wallgame-stuck-deletions "stuck|oldest_requested_at")" &&
    IFS='|' read -r stuck oldest <<< "$(tail -n +2 <<< "$out")"
  # No number is a failed read, never a 0.
  if ! [[ "${stuck:-}" =~ ^[0-9]+$ ]]; then
    note_failed_read "$DELETIONS_FAILING_FILE" "the stuck account deletions" "A deletion that got stuck"
    return
  fi
  note_good_read "$DELETIONS_FAILING_FILE" "The stuck account deletions"
  [ -s "$DELETIONS_FILE" ] && read -r last < "$DELETIONS_FILE"
  [[ "$last" =~ ^[0-9]+$ ]] || last=0
  if [ "$stuck" -gt "$last" ]; then
    send_discord "🗑️ **${stuck} account deletion(s) not finished after 24 hours** (seen ${now}), the oldest from ${oldest}. The player's login may still be at Kinde. Read the app log for [account-deletion]."
  fi
  echo "$stuck" > "$DELETIONS_FILE"
}

# --- Reported names -----------------------------------------------------------------
# A player reported the name of another one (server/name-reports.ts), and a person
# must decide. One alert when there is something to do, and one when the oldest has
# waited for 24 hours. Never the name: an alert also goes to Discord.
NAMES_FILE="$STATE_FILE.names"
NAMES_FAILING_FILE="$STATE_FILE.names-failing"

check_names() {
  [ -n "$FORFEITS_TARGET" ] && [ "$NAME_REPORTS" = "on" ] || return
  local out open oldest since="" late=0 last=0 last_late=0
  out="$(read_production wallgame-name-reports "open|oldest_reported_at")" &&
    IFS='|' read -r open oldest <<< "$(tail -n +2 <<< "$out")"
  # No number is a failed read, never a 0. The same for a date that is not one.
  if ! [[ "${open:-}" =~ ^[0-9]+$ ]] ||
    { [ "$open" -gt 0 ] && ! { [ -n "$oldest" ] && since="$(date -d "$oldest" +%s 2>/dev/null)"; }; }; then
    note_failed_read "$NAMES_FAILING_FILE" "the reported names" "A reported name"
    return
  fi
  note_good_read "$NAMES_FAILING_FILE" "The reported names"
  [ "$open" -gt 0 ] && [ $((now_epoch - since)) -gt 86400 ] && late=1
  [ -s "$NAMES_FILE" ] && read -r last last_late < "$NAMES_FILE"
  if [ "$late" = 1 ] && [ "$last_late" != 1 ]; then
    send_discord "🚩 **A reported name has waited for more than 24 hours** (seen ${now}): ${open} open, the oldest from ${oldest}. Decide with scripts/name-decision.ts."
  elif [ "$open" -gt 0 ] && [ "$last" = 0 ]; then
    send_discord "🚩 **${open} reported name(s) wait for a decision** (seen ${now}). Read and decide with scripts/name-decision.ts, within 24 hours."
  fi
  echo "$open $late" > "$NAMES_FILE"
}

# --- Engine crashes ---------------------------------------------------------------
# The bot client logs "Bot <id> will NOT be advertised: <reason>" when it
# withdraws a bot - an engine that exited, at startup or in a game - followed by
# the engine's last stderr lines ("<id> said: ..."). Read only what the log
# gained since the last run, so each crash is alerted once.
CRASH_OFFSET_FILE="$STATE_FILE.crash-offset"

# Runs on BOT_HOST with the offset and log path as arguments. Prints the log
# size on line 1, then the last withdrawal of each of up to 5 bots and the last
# 3 engine lines. The output stays under 1 KB:
# larger ssh output from the 4090 desktop can stall.
# shellcheck disable=SC2016
CRASH_SCAN='off="$1"; log="$2"
size="$(stat -c %s "$log")" || exit 1
[ "$off" -le "$size" ] 2>/dev/null || off=0
echo "$size"
found="$(tail -c +"$((off + 1))" "$log" |
  grep -aE "will NOT be advertised: | said: " |
  sed -E "s/^\[[^]]*\] \[[A-Z]+\] *//" |
  cut -c1-110)"
grep "will NOT be advertised: " <<< "$found" | tail -n 5
grep " said: " <<< "$found" | tail -n 3'

check_crashes() {
  [ -n "$BOT_HOST" ] || return
  local off out size lines
  off="$(cat "$CRASH_OFFSET_FILE" 2>/dev/null)"
  out="$("${BOT_SSH[@]}" "$BOT_HOST" "bash -s -- ${off:-0} $BOT_LOG" <<< "$CRASH_SCAN" 2>/dev/null)" || return
  size="$(head -n 1 <<< "$out")"
  [[ "$size" =~ ^[0-9]+$ ]] || return
  echo "$size" > "$CRASH_OFFSET_FILE"
  # No offset yet: start from the end of the log; history is not news.
  [ -n "$off" ] || return
  lines="$(tail -n +2 <<< "$out")"
  grep -q "will NOT be advertised: " <<< "$lines" || return
  send_discord "💥 **A bot engine crashed** (seen ${now}). The bot client withdrew it:
\`\`\`
${lines:0:900}
\`\`\`
Any game it was playing appears in a forfeit alert. Investigate the crash."
}

check_forfeits
check_deletions
check_names
check_crashes

printf '%s\n%s\n%s\n%s\n' "$state" "$fails" "$last_restart" "$slow_runs" > "$STATE_FILE"
echo "${now} reachable=${reachable} missing=[${missing# }] prev=${prev} -> state=${state} fails=${fails} check=${check_s}s slow_runs=${slow_runs}"
