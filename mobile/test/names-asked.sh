#!/bin/sh
# Every name that the phone asked for while the tests ran, from a network
# recording. It fails for the updater's maker and for the site's analytics:
#   sh mobile/test/names-asked.sh net.pcap
set -eu
names=$(tcpdump -n -r "$1" 'udp port 53' 2> /dev/null |
  sed -nE 's/.* (A|AAAA|HTTPS|Type65)\?? ([^ ]+)\.? .*/\2/p' | sort | uniq -c | sort -rn)
echo "$names"
[ -n "$names" ] || { echo "the recording has no name at all"; exit 1; }
! echo "$names" | grep -iE 'capgo|google-analytics|googletagmanager'
