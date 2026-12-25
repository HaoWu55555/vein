#!/bin/bash
# checks/example.sh PORT: uses build/tasks on the new, empty PostgreSQL or blood-pg at that port, and compares all that it prints.
set -uo pipefail
cd "$(dirname "$0")/.."; port=$1; got=$(mktemp); trap 'rm -f "$got"' EXIT
t() { echo "> $*"; ./build/tasks "$port" "$@" 2>&1 || echo "exit $?"; }
{
  t list; t setup
  t add "Water the plants" --owner Ann --due 2027-01-31 --tag home --tag "every week"
  t add "Write to Bob's sister" --owner "O'Hara" --due 2027-01-02
  t add "Buy \"good\" ink" --owner Ann --tag shop; t add "Nobody's task"
  t list; t start 1 3; t done 2
  t list --owner Ann --sort title; t list --state open; t list --tag "every week"; t list --sort due --desc --state started
  t load; t list --sort made; t list --sort "id; DROP TABLE task"; t list --state lost; t list --owner "' OR 1=1 --"
  t add "Bad day" --due 2027-02-30; t done; t done x; t done 1 99; t list --page 1; t fly
} > "$got"
diff -u checks/example.txt "$got" && echo "the example app prints what it should"
