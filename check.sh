#!/bin/bash
# Everything, side by side. The output of what fails is shown. BLOOD_PG=/path/to/pgd also runs the live checks and the example on blood-pg.
cd "$(dirname "$0")"; export PATH="$HOME/.blood/bin:$PATH"
out=$(mktemp -d); pid=; trap 'kill $pid 2> /dev/null; rm -rf "$out"' EXIT; bad=0; names=
job() { local name=$1; shift; names="$names $name"; ( "$@" > "$out/$name" 2>&1; echo $? > "$out/$name.code" ) & jobs="$jobs $!"; }
blood check || exit 1
blood build live.main -o build/live || exit 1
blood build tasks.main -o build/tasks || exit 1
job lint blood lint $(ls vein/*.blood pg/*.blood live/*.blood example/*.blood notes/*.blood | grep -v -e _tests -e package.blood)
job text blood test vein/text_tests.blood vein/derive_tests.blood
job types blood test vein/types_tests.blood
job pg blood test pg/pg_tests.blood
job laws blood test vein/laws_tests.blood
job pg_laws blood test pg/laws_tests.blood
job fake blood test vein/fake_tests.blood
job model blood test vein/model_tests.blood
job sqlite blood test vein/sqlite_tests.blood
job notes blood test notes/quick_tests.blood
job refusals node checks/refusals.mjs
job live checks/live.sh 100
if [ -n "${BLOOD_PG:-}" ]; then
  "$BLOOD_PG" "$out/example.db" 0 0 > "$out/pgd" 2>&1 & pid=$!; disown; sleep 1
  job example checks/example.sh "$(grep -oE '[0-9]+$' "$out/pgd")"
fi
wait $jobs
# This one measures time, so it runs alone.
job constants node checks/constants.mjs; wait $jobs
for name in $names; do
  if [ "$(cat "$out/$name.code")" = 0 ]; then echo "ok      $name"; else echo "FAILED  $name"; bad=1; cat "$out/$name"; fi
done
cat "$out/live" "$out/constants"; exit $bad
