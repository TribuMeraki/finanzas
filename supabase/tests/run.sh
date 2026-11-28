#!/usr/bin/env bash
# Prueba las migraciones en un Postgres local descartable: ./supabase/tests/run.sh [nombre_db]
set -euo pipefail
DB=${1:-meraki_test}
DIR=$(cd "$(dirname "$0")/.." && pwd)
dropdb --if-exists "$DB" && createdb "$DB"
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$DIR/tests/00_auth_stub.sql"
for f in "$DIR"/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q --single-transaction -d "$DB" -f "$f"; done
for f in "$DIR"/tests/[1-9]*.sql; do psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"; done
