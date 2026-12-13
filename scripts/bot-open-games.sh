#!/usr/bin/env bash
# bot-open-games: how many games the official bot client has open now, read
# from its log on the 4090 desktop (~/logs/bot-client-transformer.log).
#
# With no argument it prints ONE number and nothing else. The Warden's
# wsl-watchdog restarts WSL for a contained kernel hang only when it prints 0
# (installed as /home/nilo/bin/bot-open-games). With --detail it prints one
# line for people, under 1 KB (ssh to the desktop stalls above that):
#   open=N games=G eval=E [floor=F] [ids=a,b,c]
# ids only when 3 or fewer sessions are open. "eval" counts eval-bar replay
# sessions (bgsId "<8-char game id>_<suffix>"); a live eval bar on a game
# between people uses the bare game id, so the log cannot tell it from a game
# and it counts under "games".
#
# How it counts:
# - From the last "Successfully attached" line on: after every (re)attach the
#   server sends start_game_session again for each live game, so the sessions
#   started since then and not ended are the open ones. Paired by bgsId; an end
#   for a session that is not open (the resync ends before it restarts) is
#   ignored.
# - Plus the gap after a drop: the client logs "Disconnected: dropping N
#   session(s)" when its socket goes down, while those games stay alive on the
#   server for its 60 s disconnect grace. If that line is less than 120 s old,
#   N is a floor, so a restart cannot land while the client is away or before
#   the resync's starts are logged.
#
# It never prints log text: only counts and bgsIds taken from session lines.
# (Log lines from before 2026-12-12 hold the old official token, which the
# rotation of task 59ad2d0b made worthless; the rule stays anyway.) On any error it prints nothing and exits 1,
# so a caller that acts only on an output of "0" stays safe.
# BOT_CLIENT_LOG overrides the log path (tests).
set -u
LOG="${BOT_CLIENT_LOG:-$HOME/logs/bot-client-transformer.log}"
DETAIL=0
case "${1:-}" in
  "") ;;
  --detail) DETAIL=1 ;;
  *) exit 1 ;;
esac
[ -r "$LOG" ] || exit 1

# ONE pass over the log (a second read could meet a shorter, rewritten file
# and count nothing). Each attach line clears the open set; the last drop line
# is kept. Lines are matched only at the start of an INFO line, so a DEBUG line
# that echoes message text cannot count. The four line texts come from
# official-custom-bot-client/src/ws-client.ts; tests/bot-open-games.test.ts
# fails when one of them changes.
# Output: "<open> <games> <eval> <ids or -> <drop ts or -> <drop N or ->".
counts=$(awk '
  /^\[[^]]*\] \[INFO\] Successfully attached with / {
    split("", open); seen = 1; next
  }
  /^\[[^]]*\] \[INFO\] Starting game session / { open[$6] = 1; next }
  /^\[[^]]*\] \[INFO\] Ending game session / { delete open[$6]; next }
  /^\[[^]]*\] \[INFO\] Disconnected: dropping [0-9]+ session/ {
    dropTs = substr($1, 2, length($1) - 2); dropN = $5; next
  }
  END {
    if (!seen) exit 1
    n = 0; g = 0; e = 0; ids = ""
    for (k in open) {
      n++
      if (length(k) > 8 && substr(k, 9, 1) == "_") e++; else g++
      ids = ids (ids == "" ? "" : ",") k
    }
    if (n == 0 || n > 3) ids = "-"
    if (dropTs == "") { dropTs = "-"; dropN = "-" }
    print n, g, e, ids, dropTs, dropN
  }' "$LOG" 2>/dev/null) || exit 1
read -r open games evals ids drop_ts drop_n <<<"$counts"
case "$open" in '' | *[!0-9]*) exit 1 ;; esac

floor=0
if [ "$drop_ts" != "-" ]; then
  case "$drop_n" in '' | *[!0-9]*) exit 1 ;; esac
  at=$(date -u -d "$drop_ts" +%s 2>/dev/null) || exit 1
  now=$(date -u +%s)
  if [ $((now - at)) -lt 120 ]; then floor=$drop_n; fi
fi

total=$open
if [ "$floor" -gt "$open" ]; then total=$floor; fi

if [ "$DETAIL" = 0 ]; then
  echo "$total"
else
  line="open=$total games=$games eval=$evals"
  [ "$floor" -gt 0 ] && line="$line floor=$floor"
  [ "$ids" != "-" ] && line="$line ids=$ids"
  echo "$line"
fi
