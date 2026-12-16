#!/usr/bin/env bash
# Waits for a started HACMS and uses it a little. The Start workflow on GitHub runs this after starting the system;
# it also works on your own computer.
#
#   scripts/check_running.sh live     the web interface, the API and the database
#   scripts/check_running.sh mock     the web interface on its own

set -u
MODE="${1:-live}"
WEB="http://localhost:3000"
API="http://localhost:8000"

ok()   { printf 'ok    %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*" >&2; exit 1; }

wait_for() {  # $1 = URL, $2 = seconds
  for _ in $(seq 1 "$2"); do curl -fsS -o /dev/null "$1" 2>/dev/null && return 0; sleep 1; done
  fail "$1 did not answer within $2 seconds"
}

wait_for "$WEB/login" 420
curl -fsS "$WEB/login" | grep -q HACMS || fail "the sign-in page does not say HACMS"
ok "the sign-in page opens"
[ "$MODE" = live ] || exit 0

wait_for "$API/health" 60
token="$(curl -fsS -X POST "$API/auth/login" -H 'Content-Type: application/json' \
  -d '{"email": "m.lenihan@example.test", "password": "hacms-demo"}' | sed -n 's/.*"token": *"\([^"]*\)".*/\1/p')"
[ -n "$token" ] || fail "signing in did not return a session"
ok "the clinic manager can sign in"

get() { curl -fsS -H "Authorization: Bearer $token" "$API$1"; }
get "/kpis?clinics=1,2" | grep -q '"noShowRate"' || fail "the analytics did not load"
get "/dashboard/today" | grep -q '"rows"' || fail "the dashboard did not load"
ok "the dashboard and the analytics load from the database"

code="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token" "$API/audit")"
[ "$code" = 403 ] || fail "a clinic manager should not read the audit log, but got $code"
ok "the audit log is closed to a clinic manager"

curl -fsS -o /dev/null -D - -H "Origin: $WEB" "$API/health" | grep -qi "^access-control-allow-origin: $WEB" \
  || fail "the API does not accept the web interface's address"
ok "the web interface may call the API"
