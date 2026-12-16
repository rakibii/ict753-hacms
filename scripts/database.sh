#!/usr/bin/env bash
# Backs up and restores the demonstration database.
#
#   scripts/database.sh backup            saves it to backups/hacms-<date>-<time>.dump
#   scripts/database.sh restore FILE      replaces everything in the database with that backup
#                                         (asks first; add --yes to skip the question)
#
# It works on the Docker database if its container is running, otherwise on DATABASE_URL in .env.
# A restore runs in one transaction: if any part of it fails, the database stays as it was.
# Stop the API before a restore and start it again afterwards, so that it reads the restored data.
#
# Written for the bash 3.2 that ships with macOS.

set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ACTION="${1:-}"
FILE="${2:-}"
case "$FILE" in "" | /*) ;; *) FILE="$PWD/$FILE" ;; esac

note() { printf '  %s\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
usage() { sed -n '4,6p' "${BASH_SOURCE[0]}" | sed 's/^# *//' >&2; exit 2; }

# Homebrew and Postgres.app keep PostgreSQL's tools off the PATH.
for d in /opt/homebrew/bin /usr/local/bin /opt/homebrew/opt/postgresql@17/bin /opt/homebrew/opt/postgresql@16/bin \
  /opt/homebrew/opt/postgresql@15/bin /usr/local/opt/postgresql@17/bin /usr/local/opt/postgresql@16/bin \
  /usr/local/opt/postgresql@15/bin /Applications/Postgres.app/Contents/Versions/latest/bin \
  /Applications/Docker.app/Contents/Resources/bin; do
  case ":$PATH:" in *":$d:"*) ;; *) [ -d "$d" ] && PATH="$PATH:$d" ;; esac
done
export PATH

cd "$ROOT" || exit 1
if command -v docker >/dev/null && [ -n "$(docker compose ps -q --status running db 2>/dev/null)" ]; then
  IN_DOCKER=1; WHERE="the Docker database"
else
  IN_DOCKER=0; WHERE="the database in .env"
  URL="$(grep '^DATABASE_URL=' .env 2>/dev/null | tail -n 1 | cut -d= -f2- | sed -e 's/[[:space:]]#.*$//' -e "s/^[\"']//" -e "s/[\"']\$//")"
  URL="${URL:-postgresql://hacms:hacms@localhost:5432/hacms}"
fi

run() {  # run one of PostgreSQL's tools on that database: run <tool> <arguments>
  tool="$1"; shift
  if [ "$IN_DOCKER" = 1 ]; then
    docker compose exec -T db "$tool" -U hacms -d hacms "$@"
  else
    "$tool" -w -d "$URL" "$@"
  fi
}
data_day() { run psql -qtAc "SELECT value FROM app_meta WHERE key = 'seededFor'" </dev/null 2>/dev/null | tr -d '"'; }
size() { run psql -qtAc "SELECT count(*) FROM appointment" </dev/null 2>/dev/null; }

case "$ACTION" in backup | restore) ;; *) usage ;; esac
[ "$IN_DOCKER" = 1 ] || command -v pg_dump >/dev/null || fail "PostgreSQL's tools (pg_dump, pg_restore) were not found on this computer."
run psql -qtAc 'SELECT 1' </dev/null >/dev/null 2>&1 \
  || fail "The database cannot be reached. Start HACMS once with scripts/start.sh, or check DATABASE_URL in .env."

case "$ACTION" in
  backup)
    mkdir -p backups
    file="backups/hacms-$(date +%Y%m%d-%H%M%S).dump"
    if run pg_dump --format=custom --no-owner > "$file" && [ -s "$file" ]; then
      note "Saved $WHERE to $file"
      note "$(size) appointments, sample data for $(data_day)"
    else
      rm -f "$file"
      fail "The backup failed; the message above says why."
    fi ;;
  restore)
    [ -n "$FILE" ] || usage
    [ -s "$FILE" ] || fail "There is no backup at $FILE."
    [ "$(head -c 5 "$FILE")" = PGDMP ] || fail "$FILE is not a backup made by scripts/database.sh."
    if [ "${3:-}" != --yes ]; then
      printf '\nThis replaces everything in %s (%s appointments) with %s. Continue? [y/N] ' "$WHERE" "$(size)" "$FILE"
      read -r answer || answer=""
      case "$answer" in y | Y | yes) ;; *) note "Nothing was changed."; exit 0 ;; esac
    fi
    run pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error < "$FILE" \
      || fail "The restore failed and nothing was changed; the message above says why."
    day="$(data_day)"
    note "Restored $WHERE from $FILE"
    note "$(size) appointments, sample data for $day"
    if [ "$day" != "$(date +%Y-%m-%d)" ]; then
      note "The sample data is made fresh each day. To open this backup instead, start on its own day:"
      note "  HACMS_DEMO_NOW=${day}T09:12:00 scripts/start.sh"
    fi ;;
esac
