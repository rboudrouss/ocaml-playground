#!/usr/bin/env bash
# web/e2e/run.sh URL: the tests of web/e2e against URL, each tried up to E2E_TRIES times (1 by default),
# the others skipped when opens.mjs fails
set -uo pipefail
cd "$(dirname "$0")"
url=$1
tries=${E2E_TRIES:-1}
log=$(mktemp)
trap 'rm -f "$log"' EXIT
failed=0
for t in opens.mjs $(ls *.mjs | grep -vx opens.mjs); do
  for ((i = 1; i <= tries; i++)); do
    echo "== $t$( ((i > 1)) && echo " (try $i)")"
    node "$t" "$url" | tee "$log"
    grep -q FAILED "$log" || continue 2
  done
  [ "$t" = opens.mjs ] && { echo "the site does not open: the other tests are skipped"; exit 1; }
  failed=1
done
exit $failed
