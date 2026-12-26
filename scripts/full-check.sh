#!/usr/bin/env bash
# The full check of one commit: Prettier, ESLint, typecheck, build and every
# test file, as GitHub CI runs them. It runs on another machine, so the busy
# one we work on does not carry it (board task dee02e2a).
#
#   bun run full-check [<commit>]           default HEAD; exit 0 green, 1 red
#   bash scripts/full-check.sh --recorded   for .husky/pre-push, see below
#
# It checks the COMMIT, not the working tree. A green result is recorded for
# that exact commit in <git common dir>/full-check/green/<sha>, so every
# worktree sees it, and the pre-push hook then does not run its own checks.
#
# The other machine is in this clone's git config, because the repository is
# public:
#
#   wallgame.fullCheckHost    user@host, reached with ssh
#   wallgame.fullCheckRunner  the program here that starts a job there:
#                             <runner> --wait 60 <name> <threads> <memory> -- <command>
#   wallgame.fullCheckPath    folders to put first in PATH there (optional)
#   wallgame.fullCheckChrome  the Chrome there (optional): without one, the
#                             tests that need it are skipped, and the result
#                             names them
#
# The runner starts the command in a job folder and prints "started <unit>" and
# "folder: ~/<path> (...". The job folder gets the files log, meta (exit=<code>
# at the end) and freezes (only when the machine paused the job).
#
# A verdict is green or red. Anything that is not the commit's fault gives no
# verdict: a pause (it can end a test by its time limit), no room, a stopped
# job, a lost machine. The script says which, tries again up to TRIES times,
# and then runs the same checks here. It never tries again after a red.
set -uo pipefail

TRIES=3
THREADS=6
MEMORY=4G
# From the start of a job to its end, with the wait for a slot and any pause.
JOB_LIMIT=3600
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
CACHE=.cache/wallgame-full-check # in the other machine's home folder

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
common=$(git rev-parse --path-format=absolute --git-common-dir) || exit 2
state=$common/full-check
mkdir -p "$state/green" || exit 2

# ----- --recorded: may this push skip the checks? -----
# Reads git's pre-push lines on stdin. Exit 0 when every pushed tip has a green
# record, and at least one tip is pushed.
if [[ ${1:-} == --recorded ]]; then
  tips=0
  while read -r _ sha _; do
    [[ $sha =~ ^0+$ ]] && continue # a branch deletion pushes no commit
    commit=$(git rev-parse --verify --quiet "$sha^{commit}") || exit 1
    [[ -s $state/green/$commit ]] || exit 1
    tips=$((tips + 1))
  done
  ((tips > 0))
  exit
fi

sha=$(git rev-parse --verify --quiet "${1:-HEAD}^{commit}") || {
  echo "✗ Not a commit: ${1:-HEAD}" >&2
  exit 2
}
short=${sha:0:8}
recorded() {
  [[ -s $state/green/$sha ]] || return 1
  echo "✅ $short is already green:"
  sed 's/^/  /' "$state/green/$sha"
}
recorded && exit 0

# ----- One full check at a time for this clone -----
exec 9>"$state/lock"
if ! flock -n 9; then
  echo "→ Another full check runs; this one waits for it."
  flock 9
  recorded && exit 0
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/wallgame-full-check.XXXXXX") || exit 2
log=$work/log

# Runs one program and waits for it. In the background, because bash runs a trap
# only when its foreground command has ended. It closes the lock (9>&-), so
# nothing that outlives this script holds it.
child=""
run() {
  local code
  "$@" <&0 9>&- &
  child=$!
  wait "$child"
  code=$?
  child=""
  return "$code"
}
unit=""
stop_job() {
  [[ -z $unit ]] || "${SSH[@]}" "$host" systemctl --user stop "$unit" 9>&-
  unit=""
}
stopped() {
  trap '' HUP INT TERM
  echo "✗ Stopped."
  if [[ -n $child ]]; then
    kill -TERM "$child" 2>/dev/null
    wait "$child"
  fi
  stop_job
  exit 130
}
trap stopped HUP INT TERM

# ----- On the other machine -----
# run_there and judge return 0 (green), 1 (red), 3 (no verdict, try again) or
# 4 (no verdict, run it here), and set `why` for the last two.
why=""

send_commit() {
  # One ref per commit, so a push only ever adds one.
  run "${SSH[@]}" "$host" "mkdir -p $CACHE && { [ -d $CACHE/repo.git ] || git init -q --bare $CACHE/repo.git; }" &&
    run env GIT_SSH_COMMAND="${SSH[*]}" git push -q --no-verify "$host:$CACHE/repo.git" "$sha:refs/full-check/$sha" &&
    run "${SSH[@]}" "$host" "cat >$CACHE/full-check-run.sh" <"$here/full-check-run.sh"
}

# Waits until the job has an exit code or its unit is gone.
wait_for_job() {
  local folder=$1 end=$((SECONDS + JOB_LIMIT))
  local look='
    cd "$HOME/$1" || exit 1
    for _ in $(seq 50); do
      grep -q "^exit=" meta && { echo ended; exit; }
      systemctl --user is-active --quiet "$2" || { sleep 2; echo ended; exit; }
      sleep 1
    done
    echo runs'
  while ((SECONDS < end)); do
    run "${SSH[@]}" "$host" bash -s -- "$folder" "$unit" <<<"$look" >"$work/answer"
    case $(<"$work/answer") in
      ended) return 0 ;;
      runs) ;;
      *) run sleep 15 ;; # no answer: the machine can come back
    esac
  done
  return 1
}

run_there() {
  local folder code
  why="it does not take the commit"
  send_commit >>"$log" 2>&1 || return 4

  # shellcheck disable=SC2016 # the other machine's $HOME, $PATH and $PWD
  run "$runner" --wait 60 "wg-gate-$short" "$THREADS" "$MEMORY" -- \
    bash -c 'PATH=$1:$PATH CHROME_PATH=$2 exec bash "$HOME/$3/full-check-run.sh" "$4" "$HOME/$3/repo.git" "$PWD/result"' \
    full-check "$(git config wallgame.fullCheckPath || echo /usr/bin)" \
    "$(git config wallgame.fullCheckChrome)" "$CACHE" "$sha" >"$work/started"
  code=$?
  why="it did not start the job (exit $code)"
  [[ $code == 0 ]] || return 4
  unit=$(sed -n 's/^started //p' "$work/started")
  folder=$(sed -n 's/^folder: ~\/\([^ ]*\) .*/\1/p' "$work/started")
  [[ -n $unit && -n $folder ]] || return 4
  echo "→ $short runs on the other machine, in ~/$folder"

  why="no result after $((JOB_LIMIT / 60)) minutes"
  wait_for_job "$folder" || return 4
  why="its result did not arrive"
  run scp -q -o BatchMode=yes -o ConnectTimeout=10 "$host:$folder/*" "$work/" || return 3
  # Without an exit code it may still run, whatever systemctl said.
  ! grep -q '^exit=' "$work/meta" || unit=""
  judge
}

# The verdict of the job folder's copy in $work.
judge() {
  local code said
  code=$(sed -n 's/^exit=//p' "$work/meta")
  said=$(tail -n 1 "$work/result" 2>/dev/null)
  if [[ -e $work/freezes ]]; then
    why="the machine paused the job"
    # A red is not hidden: what failed is in the log.
    [[ $code != 1 ]] || why="$why, and checks failed in that run (see above)"
    return 3
  fi
  case $code:$said in
    0:verdict=green) return 0 ;;
    1:verdict=red) return 1 ;;
    3:*)
      why=$(sed -n 's/^✗ No verdict: //p' "$log" | tail -n 1)
      return 4
      ;;
    75:*) why="no free slot in time; nothing ran" ;;
    :*) why="the job ended without an exit code (stopped, or out of memory)" ;;
    *) why="the job ended with exit $code and the result '$said'" ;;
  esac
  return 3
}

# ----- The run, and what it leaves -----
facts() { grep -v '^verdict=' "$work/result" 2>/dev/null | tr '\n' ' '; }
# One line per try, so a red in a paused run stays on record too.
note() { echo "$(date -u +%FT%TZ) $sha $1 where=$where $(facts)${2:+why=$2}" >>"$state/history.log"; }
verdict=4
where=there
host=$(git config wallgame.fullCheckHost)
runner=$(git config wallgame.fullCheckRunner)
if [[ -z $host || -z $runner ]]; then
  why="this clone's git config names none (wallgame.fullCheckHost)"
else
  for ((try = 1; try <= TRIES; try++)); do
    find "$work" -mindepth 1 -delete
    run_there
    verdict=$?
    stop_job
    [[ ! -s $log ]] || cat "$log"
    ((verdict > 1)) || break
    note none "$why"
    echo "→ No verdict from the other machine (try $try of $TRIES): $why"
    ((verdict == 3)) || break
  done
fi
if ((verdict > 1)); then
  echo "→ The check runs here, because the other machine gives no verdict: $why"
  echo "  Load here: $(cut -d' ' -f1-3 /proc/loadavg)"
  where=here
  : >"$log"
  tail -n +1 -f --pid=$$ "$log" 9>&- &
  follow=$!
  run bash "$here/full-check-run.sh" "$sha" "$common" "$work/result" >>"$log" 2>&1
  verdict=$?
  sleep 1 # tail looks once a second
  kill "$follow" && wait "$follow" 2>/dev/null
fi

case $verdict in
  0)
    { echo "checked=$(date -u +%FT%TZ)" && echo "where=$where" && cat "$work/result"; } >"$work/record" &&
      mv "$work/record" "$state/green/$sha"
    note green
    echo "✅ $short is green. $(facts)"
    find "$work" -delete
    ;;
  1)
    note red
    echo "❌ $short is red: see the failed checks above. The whole log: $log"
    ;;
  *)
    note none
    echo "✗ $short has no verdict. The whole log: $log"
    ;;
esac
exit "$verdict"
