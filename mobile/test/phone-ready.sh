#!/bin/sh
# Waits until the Android phone that just started takes touches, at most 4 minutes.
#
# "sys.boot_completed" comes too early: for some 30 s more, each app still works on
# the start, the system bar hangs, and its window over the whole screen took a tap
# that was for our app (GitHub, 2027-01-01).
set -eu
adb="$ANDROID_HOME/platform-tools/adb"

# Until each app is done with what Android told it about the start.
date +%T
timeout 180 "$adb" shell am wait-for-broadcast-idle

# The system bar's window over the whole screen is there for the lock screen.
"$adb" shell dumpsys window windows | awk '/^ *Window #/ { ours = /NotificationShade/ } ours'
unseen=0
for _ in $(seq 1 60); do
  shade=$("$adb" shell dumpsys window windows |
    awk '/^ *Window #/ { ours = /NotificationShade/ } ours && /isVisible=/' | tr -d ' \r')
  echo "$(date +%T) $shade"
  if [ "$shade" = "isVisible=false" ]; then unseen=$((unseen + 1)); else unseen=0; fi
  [ "$unseen" -lt 3 ] || { echo "the phone is ready"; exit 0; }
  sleep 1
done
echo "the phone is not ready: the system bar's window says \"$shade\"" >&2
exit 1
