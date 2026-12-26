#!/bin/bash
# run.sh [PORT]: builds what is missing, starts blood-pg and the app, and stops both with Ctrl-C.
# PGD=/path/to/pgd says which blood-pg; without it, the one in a folder blood-pg next to vein.
# The shop is in build/shop.db; remove build/shop.db* to begin again.
set -euo pipefail
cd "$(dirname "$0")"; port=${1:-8090}; db=$((port + 1))
pgd=${PGD:-../../../blood-pg/build/pgd}
[ -x "$pgd" ] || { echo "no blood-pg at $pgd: build it there, or say where it is with PGD=/path/to/pgd"; exit 2; }
nc -z 127.0.0.1 "$port" && { echo "something answers on port $port already: perhaps this demo, http://localhost:$port"; exit 2; }
[ -x build/why ] || blood build why.main -o build/why
[ -d web/node_modules ] || bun install --cwd web --frozen-lockfile
mkdir -p build/page
bun build web/page.jsx --outfile build/page/page.js --minify --define process.env.NODE_ENV='"production"' > /dev/null
cp web/index.html web/page.css build/page/
"$pgd" build/shop.db "$db" & server=$!
trap 'kill $server 2>/dev/null; wait' EXIT
for _ in $(seq 50); do nc -z 127.0.0.1 "$db" && break; sleep 0.1; done
build/why "$db" "$port" build/page
