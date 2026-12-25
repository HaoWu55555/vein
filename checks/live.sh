#!/bin/bash
# checks/live.sh [ROUNDS]: the live checks on SQLite; also on the server POSTGRES=/path/to/postgres-17.5, whose folder `ready`
# is a new database (blood-pg's tools/postgres.sh makes one), and on BLOOD_PG=/path/to/pgd. Everything they write goes to
# a temporary folder.
set -uo pipefail
cd "$(dirname "$0")/.."; rounds=${1:-100}; work=$(mktemp -d); pids=()
trap 'kill ${pids[@]:+"${pids[@]}"} 2> /dev/null; sleep 0.3; rm -rf "$work"' EXIT
free() { node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })'; }
ready() { for _ in $(seq 100); do (exec 3<> "/dev/tcp/127.0.0.1/$1") 2> /dev/null && return; sleep 0.1; done; echo "nothing answers on port $1"; exit 1; }
status=0
run() { echo "== $1"; ./build/live "$2" "$rounds" 2>&1 || status=1; }
run SQLite sqlite
if [ -n "${BLOOD_PG:-}" ]; then
  "$BLOOD_PG" "$work/a.db" 0 0 > "$work/pgd" 2>&1 & pids+=($!); disown
  sleep 0.5; port=$(grep -oE '[0-9]+$' "$work/pgd"); ready "$port"; run blood-pg "$port"
fi
if [ -n "${POSTGRES:-}" ]; then
  port=$(free); cp -r "$POSTGRES/ready" "$work/data"
  "$POSTGRES/bin/postgres" -D "$work/data" -p "$port" -k "$work" -c listen_addresses=127.0.0.1 > "$work/postgres" 2>&1 & pids+=($!); disown
  ready "$port"; sleep 0.5; run "Postgres" "$port"
fi
exit $status
