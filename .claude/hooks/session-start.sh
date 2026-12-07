#!/bin/bash
# SessionStart hook for Claude Code on the web.
#
# Gives every cloud session the same toolchain as local development
# (docs/development.md): Node.js from .nvmrc, npm 11, project dependencies,
# and PostgreSQL 18 on localhost:5433 with the schema migrated and the API's
# role in place, so lint, typecheck and every test run immediately.
#
# Local machines are left alone: there, developers use Node 24 and
# `docker compose up -d postgres`.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(pwd)}"
CACHE_DIR="${HOME}/.cache/pms-dev"
PG_PORT=5433
PG_PACKAGE_VERSION="18.7.0-beta.19"   # @embedded-postgres/linux-x64: official PostgreSQL 18.7 binaries
PG_HOME="/opt/pms-dev/postgres-18"    # outside $HOME: the postgres user must be able to read it
PG_DATA="/var/tmp/pms-pg18-data"
PG_LOG="/var/tmp/pms-pg18.log"
# The owner runs migrations; the API works as its own least-privilege user (ADR-0002).
MIGRATION_DATABASE_URL="postgres://pms:pms@localhost:${PG_PORT}/pms"
DATABASE_URL="postgres://pms_api:pms_api@localhost:${PG_PORT}/pms"

mkdir -p "$CACHE_DIR"

log() { echo "[session-start] $*" >&2; }

# Container images can't be pulled in cloud sessions, but the npm registry is
# reachable, so both runtimes come from official binaries published there.
fetch_npm_tarball() {
  local spec="$1" dest="$2"
  local tmp
  tmp="$(mktemp -d)"
  (cd "$tmp" && npm pack --silent "$spec" >/dev/null && tar xzf ./*.tgz)
  rm -rf "$dest"
  mv "$tmp/package" "$dest"
  rm -rf "$tmp"
}

persist_path() {
  export PATH="$1:${PATH}"
  if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
    echo "export PATH=\"$1:\$PATH\"" >> "$CLAUDE_ENV_FILE"
  fi
}

# ── Node.js (major version from .nvmrc) ──────────────────────────────────────
NODE_MAJOR="$(tr -d '[:space:]' < "$PROJECT_DIR/.nvmrc")"
if [ "$(node -v 2>/dev/null | cut -d. -f1)" != "v${NODE_MAJOR}" ]; then
  NODE_HOME="${CACHE_DIR}/node-${NODE_MAJOR}"
  if [ ! -x "${NODE_HOME}/bin/node" ]; then
    NODE_VERSION="$(npm view "node-linux-x64@^${NODE_MAJOR}" version --json | tr -d '[]" \n' | tr ',' '\n' | tail -1)"
    log "installing Node.js ${NODE_VERSION}"
    fetch_npm_tarball "node-linux-x64@${NODE_VERSION}" "$NODE_HOME"
  fi
  persist_path "${NODE_HOME}/bin"
fi
log "node $(node -v)"

# ── npm 11 (what Node 24 ships with) ─────────────────────────────────────────
# The node binary above comes without npm, and the image's npm is older. npm
# writes package-lock.json differently between major versions.
NPM_MAJOR=11
if [ "$(npm -v | cut -d. -f1)" != "$NPM_MAJOR" ]; then
  NPM_HOME="${CACHE_DIR}/npm-${NPM_MAJOR}"
  if [ ! -x "${NPM_HOME}/bin/npm" ]; then
    log "installing npm ${NPM_MAJOR}"
    npm install --global --prefix "$NPM_HOME" "npm@${NPM_MAJOR}" --no-audit --no-fund >/dev/null
  fi
  persist_path "${NPM_HOME}/bin"
fi
log "npm $(npm -v)"

# ── Dependencies ─────────────────────────────────────────────────────────────
# npm install (not npm ci) so the cached container state is reused.
(cd "$PROJECT_DIR" && npm install --no-audit --no-fund >/dev/null)

# ── PostgreSQL 18 on localhost:5433 ──────────────────────────────────────────
if [ ! -x "${PG_HOME}/bin/postgres" ]; then
  log "installing PostgreSQL ${PG_PACKAGE_VERSION%%-*}"
  fetch_npm_tarball "@embedded-postgres/linux-x64@${PG_PACKAGE_VERSION}" "${CACHE_DIR}/pg-package"
  rm -rf "$PG_HOME"
  mkdir -p "$(dirname "$PG_HOME")"
  mv "${CACHE_DIR}/pg-package/native" "$PG_HOME"
  rm -rf "${CACHE_DIR}/pg-package"
  # The package lists its shared-library symlinks separately.
  node -e '
    const fs = require("fs"), path = require("path");
    const home = process.argv[1];
    for (const { source, target } of JSON.parse(fs.readFileSync(path.join(home, "pg-symlinks.json")))) {
      const link = path.join(home, target.replace(/^native\//, ""));
      if (!fs.existsSync(link)) fs.symlinkSync(path.basename(source), link);
    }' "$PG_HOME"
  chmod +x "$PG_HOME"/bin/*
fi

# PostgreSQL refuses to run as root.
if ! id postgres >/dev/null 2>&1; then
  useradd --system --no-create-home postgres
fi
as_postgres() { su postgres -s /bin/sh -c "$*"; }

if [ ! -s "${PG_DATA}/PG_VERSION" ]; then
  log "initialising database cluster"
  mkdir -p "$PG_DATA"
  chown postgres "$PG_DATA"
  as_postgres "'${PG_HOME}/bin/initdb' -D '${PG_DATA}' -U postgres -A trust -E UTF8" >/dev/null
fi

if ! as_postgres "'${PG_HOME}/bin/pg_ctl' -D '${PG_DATA}' status" >/dev/null 2>&1; then
  touch "$PG_LOG" && chown postgres "$PG_LOG"
  as_postgres "'${PG_HOME}/bin/pg_ctl' -D '${PG_DATA}' -o '-p ${PG_PORT} -k /tmp' -l '${PG_LOG}' -w start" >/dev/null
fi

# The package has no psql client, so create the owner role and the database
# through the project's own `pg` driver. As in docker-compose.yml, the owner is
# the cluster's superuser for development.
(cd "$PROJECT_DIR/apps/api" && node -e '
  const { Client } = require("pg");
  (async () => {
    const c = new Client({ host: "/tmp", port: Number(process.argv[1]), user: "postgres", database: "postgres" });
    await c.connect();
    const has = async (sql) => (await c.query(sql)).rowCount > 0;
    if (!(await has("SELECT 1 FROM pg_roles WHERE rolname = \x27pms\x27")))
      await c.query("CREATE ROLE pms LOGIN PASSWORD \x27pms\x27 SUPERUSER");
    if (!(await has("SELECT 1 FROM pg_database WHERE datname = \x27pms\x27")))
      await c.query("CREATE DATABASE pms OWNER pms");
    await c.end();
  })().catch((e) => { console.error(e.message); process.exit(1); });
' "$PG_PORT")

# ── Schema and the API's role ────────────────────────────────────────────────
export DATABASE_URL MIGRATION_DATABASE_URL
(cd "$PROJECT_DIR" && npm run --silent migrate >/dev/null && npm run --silent db:app-role >/dev/null)

if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  echo "export DATABASE_URL=\"${DATABASE_URL}\"" >> "$CLAUDE_ENV_FILE"
  echo "export MIGRATION_DATABASE_URL=\"${MIGRATION_DATABASE_URL}\"" >> "$CLAUDE_ENV_FILE"
fi

PG_VERSION="$("${PG_HOME}/bin/postgres" --version | awk '{print $NF}')"
log "ready: node $(node -v), PostgreSQL ${PG_VERSION} on localhost:${PG_PORT}"
