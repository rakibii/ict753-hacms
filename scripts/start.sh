#!/usr/bin/env bash
# HACMS launcher for macOS and Linux (70% milestone build).
#
#   scripts/start.sh            the whole system: Docker if it is running, otherwise a local PostgreSQL
#                               (with Homebrew, it offers to install PostgreSQL and Python if missing).
#                               Without PostgreSQL or Python it runs the mock version.
#   scripts/start.sh docker     PostgreSQL, API and web interface in Docker (Docker Desktop)
#   scripts/start.sh native     local PostgreSQL 15+ (Postgres.app or Homebrew) and Python 3.11+
#   scripts/start.sh mock       only the web interface, on its built-in mock API (nothing to install)
#
# The web interface runs on Node.js 20.9+. If the computer has none, the launcher downloads the official
# build from nodejs.org into .tools/node, checks it, and uses it for this folder only.
#
# Then open http://localhost:3000 (the script opens it for you). Press Ctrl+C to stop.
#
# Outside clinic hours (evenings and weekends) the demo clock starts at 09:12 on a weekday, so the daily
# queue has patients to check in. Set your own time with HACMS_DEMO_NOW=2026-12-17T09:12:00, or use the
# real time with HACMS_DEMO_NOW=off.
#
# Written for the bash 3.2 that ships with macOS.

set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-auto}"
WEB_URL="http://localhost:3000"
API_URL="http://localhost:8000"
NODE_DIST="${HACMS_NODE_DIST:-https://nodejs.org/dist/latest-v22.x}"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
fail() {
  printf '\n\033[31m%s\033[0m\n' "$*" >&2
  [ "$MODE" = mock ] || printf '\nTo run without a database instead: scripts/start.sh mock\n' >&2
  exit 1
}

# Tools installed by Homebrew, Postgres.app or nvm are often not on the PATH of a double-clicked script.
add_paths() {
  for prefix in /opt/homebrew /usr/local "$HOME/.homebrew" "$HOME/homebrew"; do
    for d in "$prefix/bin" "$prefix/opt/postgresql@17/bin" "$prefix/opt/postgresql@16/bin" "$prefix/opt/postgresql@15/bin"; do
      case ":$PATH:" in *":$d:"*) ;; *) [ -d "$d" ] && PATH="$d:$PATH" ;; esac
    done
  done
  for d in /Applications/Postgres.app/Contents/Versions/latest/bin /Applications/Docker.app/Contents/Resources/bin "$HOME/.local/bin"; do
    case ":$PATH:" in *":$d:"*) ;; *) [ -d "$d" ] && PATH="$d:$PATH" ;; esac
  done
  export PATH
}
add_paths
if [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1; fi

ask() {  # ask a yes/no question in the terminal; no answer means no
  printf '\n%s [y/N] ' "$1"
  read -r answer || return 1
  [ "$answer" = "y" ] || [ "$answer" = "Y" ] || [ "$answer" = "yes" ]
}

brew_install() {  # brew_install <formula> <why>: offer to install with Homebrew, if Homebrew is there
  command -v brew >/dev/null || return 1
  ask "$2 Install it now with Homebrew (brew install $1)?" || return 1
  brew install "$1" || return 1
  add_paths
}

port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

need_port() {  # stop early, with a clear reason, when another program holds a port this build needs
  if port_busy "$1"; then
    fail "Port $1 is already in use, probably by another HACMS window that is still running.
  Press Ctrl+C in that window (or close it), then start this one again."
  fi
}

demo_clock() {  # outside clinic hours, start the demonstration at 09:12 on a weekday (sets HACMS_DEMO_NOW)
  CLOCK="${HACMS_DEMO_NOW:-$(env_value HACMS_DEMO_NOW)}"
  if [ -z "$CLOCK" ]; then
    day="$(date +%u)"; hour="$(date +%H)"; ahead=0
    if [ "$day" -ge 6 ]; then
      ahead=$((8 - day))  # Saturday or Sunday: use Monday
    elif [ "$hour" -ge 8 ] && [ "$hour" -lt 16 ]; then
      ahead=""            # a clinic day: use the real time
    fi
    if [ -n "$ahead" ]; then
      # macOS and Linux write "in n days" differently.
      CLOCK="$(date -v+"${ahead}"d +%Y-%m-%dT09:12:00 2>/dev/null || date -d "+${ahead} day" +%Y-%m-%dT09:12:00)"
      note "The clinics are closed now, so the demo clock starts at $CLOCK (HACMS_DEMO_NOW=off uses the real time)."
    fi
  fi
  [ "$CLOCK" != off ] || CLOCK=""
  export HACMS_DEMO_NOW="$CLOCK"
}

open_when_ready() {  # $1 = URL to wait for, then open in the browser
  ( for _ in $(seq 1 180); do
      if curl -fsS -o /dev/null "$1" 2>/dev/null; then
        if command -v open >/dev/null; then open "$WEB_URL"; elif command -v xdg-open >/dev/null; then xdg-open "$WEB_URL"; fi
        exit 0
      fi
      sleep 1
    done ) &
}

ensure_env() {  # a .env with a real API_SECRET_KEY
  if [ ! -f "$ROOT/.env" ]; then cp "$ROOT/.env.example" "$ROOT/.env"; fi
  if grep -q '^API_SECRET_KEY=change-me' "$ROOT/.env" || ! grep -q '^API_SECRET_KEY=' "$ROOT/.env"; then
    key="$(openssl rand -hex 32 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(32))')"
    grep -v '^API_SECRET_KEY=' "$ROOT/.env" > "$ROOT/.env.tmp"
    printf 'API_SECRET_KEY=%s\n' "$key" | cat - "$ROOT/.env.tmp" > "$ROOT/.env" && rm -f "$ROOT/.env.tmp"
    note "Created a secret key in .env"
  fi
}

env_value() {  # value of a key in .env, without quotes or an inline comment
  [ -f "$ROOT/.env" ] || return 0
  grep "^$1=" "$ROOT/.env" | tail -n 1 | cut -d= -f2- | sed -e 's/[[:space:]]#.*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

node_ok() {
  command -v node >/dev/null || return 1
  v="$(node -p 'process.versions.node' 2>/dev/null)" || return 1
  major="${v%%.*}"; rest="${v#*.}"; minor="${rest%%.*}"
  [ "$major" -gt 20 ] || { [ "$major" -eq 20 ] && [ "$minor" -ge 9 ]; }
}

checksum_ok() {  # $1 = SHA-256, $2 = file
  if command -v shasum >/dev/null; then found="$(shasum -a 256 "$2")"; else found="$(sha256sum "$2")"; fi
  [ "${found%% *}" = "$1" ]
}

download_node() {  # the official Node.js build for this computer, into .tools/node
  case "$(uname -s) $(uname -m)" in
    "Darwin arm64") build=darwin-arm64 ;;
    "Darwin x86_64") build=darwin-x64 ;;
    "Linux x86_64") build=linux-x64 ;;
    "Linux aarch64") build=linux-arm64 ;;
    *) return 1 ;;
  esac
  say "Downloading Node.js into this folder, about 50 MB (this computer has none, or an old one)"
  listed="$(curl -fsSL "$NODE_DIST/SHASUMS256.txt" | grep -e "-$build\.tar\.gz\$")" || return 1
  archive="$ROOT/.tools/${listed##* }"
  rm -rf "${ROOT:?}/.tools" && mkdir -p "$ROOT/.tools/node" || return 1
  curl -fL --progress-bar -o "$archive" "$NODE_DIST/${listed##* }" || return 1
  checksum_ok "${listed%% *}" "$archive" || { note "The download is damaged: its checksum is wrong."; rm -rf "${ROOT:?}/.tools"; return 1; }
  tar xzf "$archive" -C "$ROOT/.tools/node" --strip-components 1 || { rm -rf "${ROOT:?}/.tools"; return 1; }
  rm -f "$archive"
}

need_node() {
  node_ok && return 0
  [ -x "$ROOT/.tools/node/bin/node" ] || download_node || return 1
  PATH="$ROOT/.tools/node/bin:$PATH"; export PATH
  node_ok
}

frontend_ready() {
  need_node || fail "Node.js 20.9 or later is needed for the web interface, and it could not be downloaded.
  Check the internet connection, or install the LTS version from https://nodejs.org, then start again."
  cd "$ROOT/frontend" || exit 1
  # npm writes this file last, so an install that was interrupted is done again.
  if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    say "Installing the web interface's packages (first run takes a minute)"
    npm ci --no-audit --no-fund --no-update-notifier || fail "npm ci failed."
  fi
}

# ---------------------------------------------------------------- mock: front end only

run_mock() {
  need_port 3000
  frontend_ready
  say "Starting the web interface on its built-in mock API"
  demo_clock
  note "Sign in as dana.whitfield@example.test with password hacms-demo"
  open_when_ready "$WEB_URL/login"
  NEXT_PUBLIC_API_MODE=mock NEXT_PUBLIC_DEMO_NOW="$HACMS_DEMO_NOW" exec npm run dev -- -p 3000
}

# ---------------------------------------------------------------- docker: everything in containers

docker_running() { command -v docker >/dev/null && docker info >/dev/null 2>&1; }

run_docker() {
  docker_running || fail "Docker is not running. Start Docker Desktop and try again, or use: scripts/start.sh native"
  ensure_env
  cd "$ROOT" || exit 1
  say "Building and starting PostgreSQL, the API and the web interface in Docker"
  demo_clock
  note "The first build downloads images and packages and takes a few minutes."
  open_when_ready "$WEB_URL/login"
  docker compose up --build
}

# ---------------------------------------------------------------- native: local PostgreSQL and Python

find_python() {
  for py in python3.13 python3.12 python3.11 python3; do
    found="$(command -v "$py")" || continue
    # Apple's own python3 is older than 3.11, and without its developer tools running it opens an install dialog.
    [ "$(uname -s)" = Darwin ] && [ "$found" = /usr/bin/python3 ] && continue
    if "$py" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' 2>/dev/null; then
      echo "$py"; return 0
    fi
  done
  return 1
}

postgres_up() { pg_isready -q -h localhost -p 5432 2>/dev/null; }

start_postgres() {
  postgres_up && return 0
  if ! command -v pg_isready >/dev/null && ! [ -d /Applications/Postgres.app ]; then
    brew_install postgresql@16 "PostgreSQL is not installed." || return 1
  fi
  command -v pg_isready >/dev/null || return 1
  note "Starting PostgreSQL"
  if command -v brew >/dev/null; then
    for f in postgresql@17 postgresql@16 postgresql@15 postgresql; do
      if brew list --formula "$f" >/dev/null 2>&1; then brew services start "$f" >/dev/null 2>&1; break; fi
    done
  fi
  if [ -d /Applications/Postgres.app ]; then open -a Postgres >/dev/null 2>&1; fi
  for _ in $(seq 1 30); do postgres_up && return 0; sleep 1; done
  return 1
}

need_python() {  # sets PY
  PY="$(find_python)" || { brew_install python@3.12 "Python 3.11 or later is needed for the API." && PY="$(find_python)"; }
}

run_native() {
  need_port 3000
  need_port 8000
  need_python || fail "Python 3.11 or later is needed: https://www.python.org/downloads/ (or: brew install python@3.12)."
  start_postgres || fail "PostgreSQL 15 or later is needed and must be running on port 5432.
  Easiest on a Mac: install Postgres.app (https://postgresapp.com), open it once and press Initialize,
  or run: brew install postgresql@16 && brew services start postgresql@16
  Docker Desktop also works: scripts/start.sh docker"
  ensure_env
  demo_clock

  # The database in DATABASE_URL; if it is not there yet, create the hacms role and database with
  # the local superuser (Postgres.app and Homebrew let the Mac's own user do this). -w: never prompt.
  DB_URL="$(env_value DATABASE_URL)"
  DB_URL="${DB_URL:-postgresql://hacms:hacms@localhost:5432/hacms}"
  if ! psql -w "$DB_URL" -qtAc 'SELECT 1' >/dev/null 2>&1; then
    note "Creating the hacms role and database"
    psql -w -h localhost -d postgres -qc "CREATE ROLE hacms LOGIN PASSWORD 'hacms'" >/dev/null 2>&1 || true
    createdb -w -h localhost -O hacms hacms >/dev/null 2>&1 || true
    psql -w "$DB_URL" -qtAc 'SELECT 1' >/dev/null 2>&1 || fail "Cannot connect to $DB_URL.
  Create the role and database yourself, for example in Postgres.app's psql:
    CREATE ROLE hacms LOGIN PASSWORD 'hacms'; CREATE DATABASE hacms OWNER hacms;
  or put a DATABASE_URL that works into .env."
  fi

  cd "$ROOT/backend" || exit 1
  if [ ! -x .venv/bin/python ]; then
    say "Creating the API's Python environment"
    "$PY" -m venv .venv || fail "Could not create a virtual environment with $PY."
  fi
  if [ ! -f .venv/.installed ] || [ requirements.txt -nt .venv/.installed ]; then
    say "Installing the API's packages"
    .venv/bin/python -m pip install -q --upgrade pip && .venv/bin/python -m pip install -q -r requirements.txt \
      && touch .venv/.installed || fail "pip install failed."
  fi

  say "Preparing the database (migrations, and synthetic data if there is none for today)"
  .venv/bin/python -m app.cli setup --if-stale || fail "Database setup failed. Is PostgreSQL running, and is DATABASE_URL in .env right?"

  say "Starting the API on $API_URL (documentation at $API_URL/docs)"
  .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 > "$ROOT/backend/api.log" 2>&1 &
  API_PID=$!
  trap 'kill $API_PID 2>/dev/null' EXIT INT TERM
  for _ in $(seq 1 40); do curl -fsS -o /dev/null "$API_URL/health" 2>/dev/null && break; sleep 0.5; done
  curl -fsS -o /dev/null "$API_URL/health" 2>/dev/null || fail "The API did not start. See backend/api.log."

  frontend_ready
  say "Starting the web interface on $WEB_URL"
  note "Sign in as dana.whitfield@example.test with password hacms-demo (the sign-in page lists every demo account)"
  open_when_ready "$WEB_URL/login"
  NEXT_PUBLIC_API_MODE=live NEXT_PUBLIC_API_BASE_URL="$API_URL" npm run dev -- -p 3000
}

# ---------------------------------------------------------------- choose

case "$MODE" in
  mock) run_mock ;;
  docker) run_docker ;;
  native) run_native ;;
  auto)
    if docker_running; then
      run_docker
    elif need_python && start_postgres; then
      run_native
    else
      say "Running without a database"
      note "The whole system needs PostgreSQL 15+ and Python 3.11+, or Docker Desktop, and they were not found here."
      note "The web interface runs on its built-in mock API instead: the same screens, rules and sample data."
      note "README.md, section 13, says how to set up the whole system."
      run_mock
    fi ;;
  *) fail "Unknown mode '$MODE'. Use: auto, docker, native or mock." ;;
esac
