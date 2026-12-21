#!/usr/bin/env bash
set -euo pipefail
export PATH="$(pg_config --bindir):$PATH"
work=$(mktemp -d /tmp/pms-pg.XXXXXXXX)
cleanup() {
  if [[ -f "$work/data/postmaster.pid" ]]; then
    pg_ctl -D "$work/data" -m fast -w stop >/dev/null || return 1
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
initdb -D "$work/data" -U pilot --auth-local=trust --auth-host=reject --encoding=UTF8 --locale=C >/dev/null
pg_ctl -D "$work/data" -o "-k $work -h ''" -l "$work/server.log" -w start >/dev/null
PMS_TEST_SOCKET="$work" node scripts/test-pilot.mjs
query() { psql -X -h "$work" -U pilot -d postgres -At -v ON_ERROR_STOP=1 -c "$1"; }
[[ $(query "SELECT count(*) FROM pms_audit WHERE action='patients.register' AND department='ICU'") == 1 ]]
[[ $(query "SELECT count(*) FROM pms_audit WHERE action='appointments.book'") == "$([[ -n ${PMS_BROWSER:-} ]] && echo 2 || echo 1)" ]]
echo "PostgreSQL audit checks passed"
pg_dump -h "$work" -U pilot -Fc -f "$work/backup.dump" postgres
createdb -h "$work" -U pilot restored
pg_restore --exit-on-error -h "$work" -U pilot -d restored "$work/backup.dump"
for db in postgres restored; do
  psql -X -h "$work" -U pilot -d "$db" -At -v ON_ERROR_STOP=1 \
    -c 'SELECT to_jsonb(d) FROM pms_departments d ORDER BY id' \
    -c 'SELECT to_jsonb(a) FROM pms_audit a ORDER BY id' > "$work/$db.rows"
done
cmp "$work/postgres.rows" "$work/restored.rows"
echo "Department records and audit history restored successfully"
