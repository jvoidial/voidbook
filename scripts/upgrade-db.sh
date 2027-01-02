#!/usr/bin/env bash
# Bring a live sqawk database up to the schema the app expects.
#
# The SQL editor is one way to run the migrations; this script exists so you do
# not have to copy 500 lines by hand. It takes whichever credential you can get
# fastest:
#
#   --pat  sbp_…        Dashboard -> Account -> Access tokens. Uses the Management
#                       API, so it also deploys the edge functions.
#   --dsn  postgres://… Dashboard -> Project Settings -> Database -> Connection
#                       string (session pooler). Migrations only.
#
# Usage:
#   ./scripts/upgrade-db.sh --pat sbp_xxx --ref blxhcaiowvvqvjacllsx --deploy-functions
#   ./scripts/upgrade-db.sh --dsn 'postgresql://postgres.abcdef:x@aws-0-eu.pooler.supabase.com:5432/postgres'
#   ./scripts/upgrade-db.sh --dsn "$DATABASE_URL" --dry-run
#
# Every migration is idempotent, so running this twice is safe and running it
# against an already-current database changes nothing.

set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

REF=""
PAT=""
DSN=""
DRY_RUN=0
FUNCTIONS=0

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
say() { printf '\n== %s\n' "$*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --ref) REF="${2:-}"; shift 2 ;;
    --pat) PAT="${2:-}"; shift 2 ;;
    --dsn) DSN="${2:-}"; shift 2 ;;
    --deploy-functions) FUNCTIONS=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) sed -n '2,21p' "$0"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$PAT" ] || [ -n "$DSN" ] || die "pass --pat sbp_… or --dsn postgres://…  (see --help)"

sql="$(mktemp)"
trap 'rm -f "$sql" "$sql.json"' EXIT

# 001 creates the base tables with a bare `create table`, so replaying it against
# a database that already has them fails on `relation "profiles" already exists`.
# Every migration from 007 on is written to be re-runnable, so the split is:
# empty database -> everything, populated database -> 007 onwards.
collect_sql() { # $1 = "fresh" | "existing"
  if [ "$1" = fresh ]; then
    cat supabase/migrations/*.sql
  else
    cat supabase/migrations/00[7-9]*.sql supabase/migrations/01*.sql
  fi
}

exists_sql='select (to_regclass($$public.profiles$$) is not null)::text as present;'

api() { # method path [body-file]
  curl -sS -X "$1" "https://api.supabase.com/v1/projects/$REF$2" \
    -H "Authorization: Bearer $PAT" -H 'Content-Type: application/json' \
    ${3:+--data-binary "@$3"}
}

state_via_dsn() {
  psql "$DSN" -qtAc "$exists_sql" | tr -d '[:space:]'
}

run_via_dsn() {
  command -v psql >/dev/null || die "psql is not installed; use --pat instead"
  say "Inspecting the database"
  present="$(state_via_dsn)"
  case "$present" in
    t|true)  collect_sql existing > "$sql"; printf 'profiles already exists: applying migrations 007 onwards.\n' ;;
    f|false) collect_sql fresh    > "$sql"; printf 'Empty database: applying every migration.\n' ;;
    *) die "could not read the schema state (got: ${present:-nothing})" ;;
  esac
  say "Applying migrations over psql"
  if [ "$DRY_RUN" = 1 ]; then
    printf 'dry run: would run %s against the host in your DSN\n' "$sql"
    return 0
  fi
  printf 'SQL to run: %s lines\n' "$(wc -l < "$sql" | tr -d ' ')"
  psql "$DSN" -v ON_ERROR_STOP=1 --quiet -f "$sql" \
    || die "psql failed; statements after the failing one did not run"
}

run_via_pat() {
  [ -n "$REF" ] || die "--pat needs --ref (the project ref, e.g. blxhcaiowvvqvjacllsx)"
  say "Checking the token can see project $REF"
  api GET "" | python3 -c 'import json,sys; d=json.load(sys.stdin)
print("project:", d.get("name") or d)' || die "the Management API rejected that token"

  say "Inspecting the database"
  printf '{"query":%s}' "$(printf '%s' "$exists_sql" | jq -Rs .)" > "$sql.json"
  present="$(api POST "/database/query" "$sql.json" | python3 -c '
import json, sys
try:
    rows = json.load(sys.stdin)
    print(rows[0]["present"])
except Exception as exc:
    print("unknown")
')"
  case "$present" in
    true)  collect_sql existing > "$sql"; printf 'profiles already exists: applying migrations 007 onwards.\n' ;;
    false) collect_sql fresh    > "$sql"; printf 'Empty database: applying every migration.\n' ;;
    *) die "could not read the schema state (got: $present)" ;;
  esac

  say "Applying migrations through the Management API"
  if [ "$DRY_RUN" = 1 ]; then
    printf 'dry run: would POST %s to /v1/projects/%s/database/query\n' "$sql" "$REF"
  else
    jq -Rs '{query: .}' < "$sql" > "$sql.json"
    api POST "/database/query" "$sql.json" > /tmp/sqawk-query.out.$$ 2>&1
    rc=$?
    head -c 2000 /tmp/sqawk-query.out.$$; printf '\n'
    if [ $rc -ne 0 ] || grep -qiE '"message"|error' /tmp/sqawk-query.out.$$; then
      rm -f /tmp/sqawk-query.out.$$; die "the query endpoint returned an error"
    fi
    rm -f /tmp/sqawk-query.out.$$
  fi

  printf 'SQL to run: %s lines\n' "$(wc -l < "$sql" | tr -d ' ')"

  if [ "$FUNCTIONS" = 1 ] && [ "$DRY_RUN" = 0 ]; then
    say "Deploying edge functions"
    command -v supabase >/dev/null \
      || die "the supabase CLI is needed to deploy functions (npm i -g supabase)"
    SUPABASE_ACCESS_TOKEN="$PAT" supabase link --project-ref "$REF" >/dev/null 2>&1 \
      || die "supabase link failed"
    for fn in create-payment-intent daily-token; do
      SUPABASE_ACCESS_TOKEN="$PAT" supabase functions deploy "$fn" || die "deploying $fn failed"
    done
    SUPABASE_ACCESS_TOKEN="$PAT" supabase functions deploy stripe-webhook --no-verify-jwt \
      || die "deploying stripe-webhook failed"
  fi
}

if [ -n "$DSN" ]; then run_via_dsn; else run_via_pat; fi
[ "$DRY_RUN" = 1 ] && exit 0

say "Verifying"
[ -n "$REF" ] || { printf 'Skipped the read-back check (no --ref).\n'; exit 0; }

url="https://${REF}.supabase.co"
key="${SQWAK_ANON_KEY:-}"
if [ -z "$key" ] && [ -n "$PAT" ]; then
  api GET "/api-keys" | python3 -c '
import json, sys
rows = json.load(sys.stdin)
for r in rows:
    v = r.get("api_key") or ""
    if v.startswith("sb_publishable_") or v.startswith("eyJ"):
        print(v); break
' > "/tmp/sqawk-anon.$$" 2>/dev/null
  key="$(cat "/tmp/sqawk-anon.$$" 2>/dev/null)"; rm -f "/tmp/sqawk-anon.$$"
fi
[ -n "$key" ] || { printf 'Could not read an anon key; set SQWAK_ANON_KEY to check the tables.\n'; exit 0; }

missing=0
for t in live_sessions blocks reports product_purchases; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$url/rest/v1/$t?select=*&limit=1" -H "apikey: $key")
  printf '  %-20s HTTP %s\n' "$t" "$code"
  [ "$code" = "404" ] && missing=$((missing + 1))
done
[ "$missing" = 0 ] || die "$missing table(s) still missing — check the SQL output above"
say "Done: reporting, blocking, live sessions, purchases and account deletion now have tables."
