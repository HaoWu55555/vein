#!/bin/bash
# checks/on-5950x.sh [ROUNDS]: the live checks on real Postgres 17.5, on the 5950X.
set -euo pipefail
cd "$(dirname "$0")/.."
job=$(jr submit --on 5950x --needs blood --cpus 16 --mem 12G -- "blood pkg fetch && blood build live.main -o build/live && POSTGRES=\$HOME/blood-tools/postgres-17.5 checks/live.sh ${1:-500}" | grep -oE '5950x:[0-9]+')
jr wait "$job"
