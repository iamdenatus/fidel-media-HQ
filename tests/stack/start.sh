#!/usr/bin/env bash
# TEST ONLY: throwaway Postgres + PostgREST + stub server. Needs Postgres 16 binaries and $POSTGREST.
set -e
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
POSTGREST=${POSTGREST:-/tmp/pgrst/postgrest}
D=/tmp/fmhq-pg
pkill -f 'postgrest /tmp/fmhq' || true; pkill -f 'tests/stack/server' || true
[ -d $D ] && su postgres -c "$PGBIN/pg_ctl -D $D stop -m immediate" >/dev/null 2>&1 || true
rm -rf $D; mkdir -p $D; chown postgres $D
su postgres -c "$PGBIN/initdb -D $D -U postgres --auth=trust" >/dev/null
su postgres -c "$PGBIN/pg_ctl -D $D -o '-p 5439 -k /tmp' -l /tmp/fmhq-pg.log start" >/dev/null
P="psql -q -v ON_ERROR_STOP=1 -h /tmp -p 5439 -U postgres"
$P -c 'create database fmhq'
$P -d fmhq <<'SQL'
create role anon nologin; create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid $$;
grant usage on schema auth to authenticated, anon;
SQL
$P -d fmhq -f supabase/migrations/0001_init.sql -f supabase/migrations/0003_scheduling.sql -f supabase/migrations/0004_investigations.sql
cat > /tmp/fmhq-pgrst.conf <<CONF
db-uri = "postgres://postgres@/fmhq?host=/tmp&port=5439"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "test-only-secret-test-only-secret-32+"
server-port = 3000
CONF
nohup $POSTGREST /tmp/fmhq-pgrst.conf > /tmp/fmhq-pgrst.log 2>&1 &
npx esbuild tests/stack/server.ts --bundle --platform=node --format=esm --packages=external --outfile=node_modules/.cache/stack-server.mjs --log-level=warning
nohup node node_modules/.cache/stack-server.mjs tests/stack/server > /tmp/fmhq-server.log 2>&1 &
sleep 2; cat /tmp/fmhq-server.log
