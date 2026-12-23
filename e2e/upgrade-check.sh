#!/usr/bin/env bash
# Checks the upgrade procedure on the production images (#155, docs/upgrade.md); CI runs it on a fresh stack.
# The "next version" is this checkout plus one migration, committed on a local branch that is never pushed.
# It proves that:
#   - a plain migrate of a new version onto a pharmacy is refused without a pre-upgrade backup;
#   - deploy/upgrade.sh stops before migrating when its backup fails, and the old version runs again, untouched;
#   - with a working backup it upgrades;
#   - deploy/rollback.sh brings back the previous version and the data as it was before the upgrade.
# It switches this checkout between versions and ends on the one it started from. Uses a throwaway GPG key.
#   UPGRADE_CHECK_CONFIRM=yes e2e/upgrade-check.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ "${UPGRADE_CHECK_CONFIRM:-}" = yes ] || {
  echo 'This replaces the database of the running stack. Set UPGRADE_CHECK_CONFIRM=yes to run it.' >&2
  exit 1
}

COMPOSE="docker compose -f deploy/compose.yml --env-file deploy/.env"
KEY_DIR=deploy/backup-key
NEXT=upgrade-check-next
work=$(mktemp -d)
export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
start=$(git rev-parse HEAD)
start_ref=$(git symbolic-ref --quiet --short HEAD || echo "$start")
trap 'git checkout --quiet "$start_ref"; git branch -D --quiet "$NEXT" 2>/dev/null; rm -rf "$work"; rm -f "$KEY_DIR/public-key.asc" deploy/upgrade-last' EXIT

say() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }
sql() { $COMPOSE exec -T postgres psql -U pms -d pms -tAXc "$1"; }
healthy() { curl -ksf -o /dev/null https://localhost/api/v1/health; }
image() { docker image inspect --format '{{.Id}}' "$1"; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail 'the checkout has local changes'

say 'A pharmacy, with a throwaway backup key'
printf 'upgrade-check passphrase\n' >"$work/passphrase"
gpg --batch --pinentry-mode loopback --passphrase-file "$work/passphrase" \
  --quick-gen-key 'PMS upgrade check <upgrade-check@example.invalid>' rsa3072 encr never 2>/dev/null
gpg --armor --export >"$work/public-key.asc"
gpg --batch --pinentry-mode loopback --passphrase-file "$work/passphrase" --armor --export-secret-keys >"$work/private-key.asc"
$COMPOSE exec -T api sh -c 'cat > /tmp/setup.json && node api/dist/setup.mjs /tmp/setup.json' <docs/setup.example.json >/dev/null
$COMPOSE exec -T api node api/dist/create-admin.mjs admin 'Upgrade Check Administrator' >/dev/null
migrations=$(sql 'SELECT count(*) FROM pgmigrations')
users=$(sql 'SELECT count(*) FROM app_user')
pharmacy=$(sql 'SELECT name_en FROM organization')
old_image=$(image pms:local)

say "The next version: one more migration, on the local branch $NEXT"
git switch --quiet -c "$NEXT"
cat >apps/api/src/db/migrations/9999_upgrade_check.cjs <<'EOF'
// Only in e2e/upgrade-check.sh's throwaway "next version"; never committed to a shared branch.
exports.up = (pgm) => pgm.sql('CREATE TABLE upgrade_check (id int)');
exports.down = false;
EOF
git add apps/api/src/db/migrations/9999_upgrade_check.cjs
git -c user.name='upgrade check' -c user.email='upgrade-check@example.invalid' commit --quiet -m 'upgrade check: next version'
PMS_IMAGE=pms:next $COMPOSE build migrate >/dev/null 2>&1 || fail 'the next version did not build'
git checkout --quiet "$start_ref"   # CI checks out a detached merge commit, so not `git switch -`

say 'A plain migrate of the next version onto the pharmacy is refused without a pre-upgrade backup'
if PMS_IMAGE=pms:next $COMPOSE run --rm -T migrate >"$work/out" 2>&1; then cat "$work/out"; fail 'it migrated'; fi
grep -q 'Not migrating: 1 new migration(s) (9999_upgrade_check)' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }
[ "$(sql "SELECT to_regclass('public.upgrade_check') IS NULL")" = t ] || fail 'the migration ran'

say 'An upgrade whose backup fails (no public key) stops before migrating, and the old version runs again'
rm -f "$KEY_DIR/public-key.asc"
if deploy/upgrade.sh "$NEXT" >"$work/out" 2>&1; then cat "$work/out"; fail 'the upgrade went ahead'; fi
grep -q 'no pre-upgrade backup, so nothing was migrated' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }
! grep -q '== Migrating' "$work/out" || fail 'it reached the migration'
[ "$(sql "SELECT to_regclass('public.upgrade_check') IS NULL")" = t ] || fail 'the database was migrated'
[ "$(sql 'SELECT count(*) FROM pgmigrations')" = "$migrations" ] || fail 'migrations were applied'
[ "$(git rev-parse HEAD)" = "$start" ] || fail 'the checkout was not put back'
[ "$(image pms:local)" = "$old_image" ] || fail 'the old image was not put back'
healthy || fail 'the old version is not answering'

say 'With a working backup the upgrade goes through'
cp "$work/public-key.asc" "$KEY_DIR/public-key.asc"
deploy/upgrade.sh "$NEXT" >"$work/out" 2>&1 || { cat "$work/out"; fail 'the upgrade failed'; }
[ "$(sql "SELECT to_regclass('public.upgrade_check') IS NOT NULL")" = t ] || fail 'the new migration did not run'
[ "$(git rev-parse HEAD)" = "$(git rev-parse "$NEXT")" ] || fail 'the checkout is not the new version'
[ "$(image pms:local)" != "$old_image" ] || fail 'the new image is not running'
backup=$(sed -n 2p deploy/upgrade-last)
[ "$(sql "SELECT status || ' ' || verification FROM backup_run WHERE file_name = '$backup'")" = 'succeeded readable' ] ||
  fail "the pre-upgrade backup $backup is not recorded as read back"
healthy || fail 'the new version is not answering'

say 'Work done on the new version, then the rollback'
sql "UPDATE organization SET name_en = 'Changed after the upgrade'" >/dev/null
ROLLBACK_CONFIRM=REPLACE deploy/rollback.sh --private-key "$work/private-key.asc" \
  --passphrase-file "$work/passphrase" >"$work/out" 2>&1 || { cat "$work/out"; fail 'the rollback failed'; }
grep -q 'Restore complete: audit chain intact, stock ledger sound, attachments intact' "$work/out" ||
  { cat "$work/out"; fail 'the restore was not verified'; }
[ "$(sql "SELECT to_regclass('public.upgrade_check') IS NULL")" = t ] || fail 'the new schema is still there'
[ "$(sql 'SELECT count(*) FROM pgmigrations')" = "$migrations" ] || fail 'the migrations are not as before'
[ "$(sql 'SELECT count(*) FROM app_user')" = "$users" ] || fail 'the users are not as before the upgrade'
[ "$(sql 'SELECT name_en FROM organization')" = "$pharmacy" ] || fail 'a change made after the upgrade survived'
[ "$(git rev-parse HEAD)" = "$start" ] || fail 'the checkout is not the previous version'
[ "$(image pms:local)" = "$old_image" ] || fail 'the previous image is not running'
healthy || fail 'the previous version is not answering'
$COMPOSE exec -T api node api/dist/audit-verify.mjs >/dev/null || fail 'the audit chain does not verify'
grep -q 'rolled back' deploy/upgrade-history.log || fail 'the rollback is not in the history'

say 'Upgrade checks passed'
