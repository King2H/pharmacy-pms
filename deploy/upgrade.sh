#!/usr/bin/env bash
# Upgrades the pharmacy server to another version (#155, revised review CA-02; docs/upgrade.md).
#
#   deploy/upgrade.sh <version>            a release tag such as v1.1.0, or a commit
#   deploy/upgrade.sh <version> --no-build the images for <version> are already built (CI)
#
# In order, stopping at the first failure:
#   1. keeps the running images as pms:previous and pms-backup:previous, for a rollback;
#   2. checks out <version> and builds its images while the pharmacy keeps working;
#   3. stops the API and the backup service, so nothing is written after the backup;
#   4. makes a pre_upgrade backup, read back in full; if it fails, the old version is started again, untouched;
#   5. migrates (the migrate step itself refuses without that backup); if no migration was applied, the old
#      version is started again;
#   6. starts the new version and waits until it is healthy.
# After step 5 has changed the database, going back means a restore: deploy/rollback.sh.
# Each upgrade is written to deploy/upgrade-history.log; deploy/upgrade-last holds what a rollback needs.
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE=(docker compose -f deploy/compose.yml --env-file deploy/.env)
HISTORY=deploy/upgrade-history.log
LAST=deploy/upgrade-last

say() { printf '\n== %s\n' "$*"; }
stop() {
  printf '\nUPGRADE STOPPED: %s\n' "$*" >&2
  exit 1
}
log() { printf '%s  %s -> %s  %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${from:0:12}" "${to:0:12}" "$*" >>"$HISTORY"; }
sql() { "${COMPOSE[@]}" exec -T postgres psql -U pms -d pms -tAXc "$1"; }

target=${1:-}
[ -n "$target" ] || stop 'say which version to upgrade to, for example: deploy/upgrade.sh v1.1.0'
build=yes
[ "${2:-}" = --no-build ] && build=no

[ -f deploy/.env ] || stop 'deploy/.env is missing: this is not an installed server (docs/deployment.md)'
git diff --quiet HEAD -- || stop 'the checkout has local changes: commit or remove them first'
from=$(git rev-parse HEAD)
to=$(git rev-parse --verify --quiet "$target^{commit}") || stop "no version $target (try git fetch --tags first)"
docker image inspect pms:local pms-backup:local >/dev/null 2>&1 ||
  stop 'no running installation to upgrade: install with docs/deployment.md'
[ "$("${COMPOSE[@]}" ps --status running --services | grep -cx postgres)" = 1 ] ||
  stop 'the database is not running: start the installation first'

# Puts the running version back as it was: its images, its checkout, its services.
restore_previous() {
  docker tag pms:previous pms:local
  docker tag pms-backup:previous pms-backup:local
  git checkout --quiet "$from"
  "${COMPOSE[@]}" up -d --wait
}

say "Keeping the running version (${from:0:12}) for a rollback"
docker tag pms:local pms:previous
docker tag pms-backup:local pms-backup:previous

say "Checking out $target (${to:0:12})"
git checkout --quiet "$to"
if [ "$build" = yes ]; then
  say 'Building the new version while the pharmacy keeps working'
  if ! "${COMPOSE[@]}" build migrate backup; then
    git checkout --quiet "$from"
    log 'build failed; nothing changed'
    stop 'the new version did not build; the pharmacy is still on the old one, untouched'
  fi
fi

say 'Stopping the API and the backup service: the counters are unavailable from now until the end'
"${COMPOSE[@]}" stop api backup

say 'Backing up before the upgrade (encrypted, read back in full)'
if ! "${COMPOSE[@]}" run --rm --no-deps backup run --kind pre_upgrade; then
  say 'The backup failed: starting the old version again, without migrating'
  restore_previous
  log 'pre-upgrade backup failed; old version restarted, database untouched'
  stop 'no pre-upgrade backup, so nothing was migrated; the old version is running again (docs/backup.md says why backups fail)'
fi
backup=$(sql "SELECT file_name FROM backup_run WHERE kind = 'pre_upgrade' AND status = 'succeeded'
              AND started_at > now() - interval '1 hour' ORDER BY started_at DESC LIMIT 1")
[ -n "$backup" ] || stop 'the backup reported success but is not recorded; nothing was migrated'
printf '%s\n%s\n' "$from" "$backup" >"$LAST"

say 'Migrating the database'
before=$(sql 'SELECT count(*) FROM pgmigrations')
if ! "${COMPOSE[@]}" run --rm migrate; then
  if [ "$(sql 'SELECT count(*) FROM pgmigrations')" = "$before" ]; then
    say 'No migration was applied: starting the old version again'
    restore_previous
    log "migration failed before changing the database; old version restarted (backup $backup)"
    stop 'the migration failed without changing the database; the old version is running again'
  fi
  log "migration failed after changing the database; roll back with $backup"
  stop "the migration failed part-way. Roll back: deploy/rollback.sh --private-key <file> (it restores $backup)"
fi

say 'Starting the new version'
if ! "${COMPOSE[@]}" up -d --wait; then
  log "new version did not start; roll back with $backup"
  stop "the new version did not start. Roll back: deploy/rollback.sh --private-key <file> (it restores $backup)"
fi

log "upgraded; pre-upgrade backup $backup"
say "Upgraded to $target. Pre-upgrade backup: $backup. Rollback if needed: docs/upgrade.md"
