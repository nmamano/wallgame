#!/usr/bin/env bash
# One full check of one commit on this machine, in a clean copy. The caller is
# scripts/full-check.sh; it sends this file to the desktop, or runs it here.
#
#   full-check-run.sh <sha> <repo> <result file>
#
# <repo> is a git directory that has the commit. The checks are the commit's
# own and the same as in .github/workflows/ci.yml. A run writes only to
# ~/.cache/wallgame-full-check and to a folder in /tmp, with a HOME and a TMPDIR
# of its own, so a test cannot touch this machine's bots or settings.
#
# Exit 0: every check passed. Exit 1: a check failed. Exit 3: no verdict, and
# the last line of the output has the reason. The result file gets one
# key=value line per fact; its last line is the verdict.
set -uo pipefail

sha=$1 repo=$2 result=$3
# A caller can point git at its own repository (a hook does, and `git rebase
# --exec` in a linked worktree), and those variables beat -C: the checkout below
# would then change the caller's files (task 8d8bf577). The list is git's own.
# shellcheck disable=SC2046 # one word per variable name
unset $(git rev-parse --local-env-vars)
root=${XDG_CACHE_HOME:-$HOME/.cache}/wallgame-full-check
run=$root/run
# A run takes about 4 minutes; this ends a group of checks that hangs.
LIMIT=15m

no_verdict() {
  echo "✗ No verdict: $1"
  exit 3
}
fact() { echo "$1" >>"$result"; }

mkdir -p "$root" || no_verdict "cannot write $root"
: >"$result" || no_verdict "cannot write $result"

# One run at a time on this machine. The checks inherit this lock: when only
# this script is killed, they go on, and the lock keeps the next run away from
# their folder.
exec 8>"$root/run.lock"
flock -n 8 || no_verdict "another full check runs on this machine"

# Only this script makes these two folders, and they hold nothing but one run. A
# run that was killed leaves them, so they are removed at the start too. The
# temporary files are in /tmp because Chrome puts a socket there, and the path of
# a socket can have 107 characters at most.
remove_run() {
  local old
  old=$(cat "$root/tmpdir" 2>/dev/null)
  cd / && rm -rf -- "${root:?}/run" || return 1
  [[ ! $old =~ ^/tmp/wg\.[A-Za-z0-9]{6}$ ]] || rm -rf -- "$old"
}
remove_run || no_verdict "cannot empty $run"
trap remove_run EXIT
# The running group of checks. Bash runs a trap only when its foreground command
# has ended, so the checks run in the background and this script waits.
group=""
stop_checks() {
  trap '' HUP INT TERM
  if [[ -n $group ]]; then
    kill -TERM -- "-$group"
    for _ in $(seq 50); do
      kill -0 -- "-$group" || break
      sleep 0.2
    done
    kill -KILL -- "-$group"
  fi 2>/dev/null
  echo "✗ No verdict: stopped"
  exit 3
}
trap stop_checks HUP INT TERM
mkdir -p "$run/home" || no_verdict "cannot write $run"
tmp=$(mktemp -d /tmp/wg.XXXXXX) && echo "$tmp" >"$root/tmpdir" ||
  no_verdict "cannot write /tmp"

# ----- The commit and its tools -----
# The new repository borrows the objects of <repo>.
{ git init -q "$run/src" &&
  echo "$(cd "$repo" && pwd)/objects" >"$run/src/.git/objects/info/alternates" &&
  git -C "$run/src" checkout -q --detach "$sha" &&
  [[ $(git -C "$run/src" rev-parse HEAD) == "$sha" ]]; } ||
  no_verdict "cannot check out $sha"
cd "$run/src" || no_verdict "cannot check out $sha"

# Before HOME changes: Bun's package cache is shared, and pinned-bun.sh keeps
# its Bun in the cache folder.
export BUN_INSTALL_CACHE_DIR=${BUN_INSTALL_CACHE_DIR:-$HOME/.bun/install/cache}
pinned=$(sed -n 's/^ARG BUN_VERSION=//p' Dockerfile)
with_bun=$(PATH="$HOME/.bun/bin:$PATH" sh scripts/pinned-bun.sh printenv PATH </dev/null)
[[ -n $pinned && -n $with_bun ]] || no_verdict "this commit cannot name its Bun"
PATH=$with_bun
[[ $(bun --version) == "$pinned" ]] || no_verdict "no Bun $pinned here"

# A missing tool would skip tests, or fail them for no fault of the commit.
for tool in ffmpeg cmake g++; do
  command -v "$tool" >/dev/null || no_verdict "no $tool here"
done
node --input-type=module -e 'process.exit(import.meta.main ? 0 : 1)' 2>/dev/null ||
  no_verdict "the tests need Node 22.18 or later, and this is $(node --version 2>&1)"
docker info >/dev/null 2>&1 || no_verdict "Docker does not answer"

export HOME=$run/home TMPDIR=$tmp
# With these, Bun leaves the names of skipped tests out of its output.
unset CLAUDECODE AGENT REPL_ID

{ bun install --frozen-lockfile && bun install --cwd frontend --frozen-lockfile; } \
  >"$run/install.log" 2>&1 || {
  cat "$run/install.log"
  no_verdict "bun install failed"
}
echo "✅ Checkout and install ($SECONDS s)"

# ----- The checks -----
# ESLint runs alone: it takes 3.6 GiB (GitHub CI, 2026-12-25), and a run on the
# desktop has 4. Every group runs, so one run shows every failure.
tests=$run/tests.log
: >"$tests"
failed=0
checks() {
  local code
  # timeout gives itself and the checks a process group of their own.
  timeout "$LIMIT" sh scripts/run-parallel.sh "$@" &
  group=$!
  wait "$group"
  code=$?
  group=""
  [[ $code != 124 ]] || echo "❌ Stopped after $LIMIT: $1 and the checks beside it"
  [[ $code == 0 ]] || failed=1
}
checks "ESLint" "bun run lint:check"
checks \
  "Prettier" "bun run format:check" \
  "Typecheck" "bun run typecheck"
checks \
  "Tests" "bun run test >'$tests' 2>&1 || { cat '$tests'; exit 1; }" \
  "Build" "bun run build"

# ----- The verdict -----
# The memory of this run's own group, when it is a job on the desktop.
cgroup=/sys/fs/cgroup$(sed -n 's/^0:://p' /proc/self/cgroup)
if [[ $cgroup == */job-* && -r $cgroup/memory.events ]]; then
  # The peak has the file cache in it, so it often is the whole limit. Swap is
  # the sign that the limit is too small.
  fact "memory_peak_mib=$(($(cat "$cgroup/memory.peak") / 1048576))"
  fact "swap_peak_mib=$(($(cat "$cgroup/memory.swap.peak") / 1048576))"
  kills=$(sed -n 's/^oom_kill //p' "$cgroup/memory.events")
  [[ $kills == 0 ]] || no_verdict "the memory limit ended $kills of its processes"
fi

found=$(sed -n 's/^Found \([0-9]*\) test files.*/\1/p' "$tests")
passed=$(sed -n 's/^Results: \([0-9]*\) passed, .*/\1/p' "$tests")
fact "seconds=$SECONDS"
fact "test_files=${found:-0}"
fact "test_files_passed=${passed:-0}"
fact "skipped_tests=$(sed -n 's/^Skipped tests: //p' "$tests" | grep . || echo 0)"
# scripts/run-tests.ts prints this line before anything of the commit has run.
# It holds also when another check failed: that one is in the log.
no_database="No test file ran: the test database did not start"
! grep -qxF "$no_database" "$tests" || no_verdict "${no_database,}"
# The runner's summary: what it skipped, its time and its slowest files.
sed -n '/^Results:/,$p' "$tests"
if [[ $failed == 0 && -n $found && $found == "$passed" ]]; then
  fact "verdict=green"
  exit 0
fi
[[ $failed == 1 ]] || echo "❌ The tests did not all run: ${found:-0} files found, ${passed:-0} passed"
fact "verdict=red"
exit 1
