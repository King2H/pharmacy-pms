#!/usr/bin/env bash
# Checks the backup service on the running production stack (#151, docs/backup.md); CI runs it after the E2E
# journeys, so the database holds their data. Uses a throwaway GPG key, never a real one.
#   COMPOSE="docker compose -f deploy/compose.yml --env-file deploy/.env" e2e/backup-check.sh
set -euo pipefail

COMPOSE=${COMPOSE:-docker compose -f deploy/compose.yml --env-file deploy/.env}
KEY_DIR=deploy/backup-key
work=$(mktemp -d)
export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
trap 'rm -rf "$work"; rm -f "$KEY_DIR/public-key.asc"' EXIT

say() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }
backup() { $COMPOSE run --rm --no-deps -T backup "$@"; }
sql() { $COMPOSE exec -T postgres psql -U pms -d pms -tAXc "$1"; }

# The nightly loop would race these runs for the backup lock.
$COMPOSE stop backup >/dev/null
[ -w "$KEY_DIR" ] || fail "$KEY_DIR is missing or not writable (it is kept in the repository)"
rm -f "$KEY_DIR/public-key.asc"

say 'Without a public key a backup fails, is recorded as failed and leaves no file'
if backup run >"$work/out" 2>&1; then cat "$work/out"; fail 'a backup without a key succeeded'; fi
grep -q 'No backup public key' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }
[ "$(sql "SELECT status FROM backup_run ORDER BY started_at DESC LIMIT 1")" = failed ] || fail 'the run was not recorded as failed'

say 'A private key on the server is refused'
gpg --batch --pinentry-mode loopback --passphrase '' --quick-gen-key 'PMS backup check <backup-check@example.invalid>' rsa3072 encr never 2>/dev/null
gpg --batch --pinentry-mode loopback --passphrase '' --armor --export-secret-keys >"$KEY_DIR/public-key.asc"
if backup run >"$work/out" 2>&1; then fail 'a private key was accepted'; fi
grep -q 'PRIVATE key' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }

gpg --armor --export >"$KEY_DIR/public-key.asc"

say 'A backup restored as a test: the audit chain and the stock ledger of the copy are verified'
backup run --restore-test | tee "$work/out"
grep -q 'restored as a test: audit chain intact, stock ledger sound' "$work/out" || fail 'no restore test'
sql "SELECT checks FROM backup_run WHERE verification = 'restored' ORDER BY started_at DESC LIMIT 1"
[ "$(sql "SELECT datname FROM pg_database WHERE datname = 'pms_restore_test'")" = '' ] || fail 'the scratch database was left behind'

say 'A nightly-style backup, read back in full'
sleep 1 # file names are per second
backup run --kind pre_upgrade | tee "$work/out"
grep -q 'read back in full' "$work/out" || fail 'not read back'
restored=$(sql "SELECT file_name FROM backup_run WHERE verification = 'restored' ORDER BY started_at DESC LIMIT 1")
$COMPOSE run --rm --no-deps -T --entrypoint ls backup /backups >"$work/files"
grep -qx "$restored" "$work/files" || fail 'rotation removed the same day'"'"'s earlier backup'
! grep -q '\.partial$' "$work/files" || fail 'a partial file was left behind'

say 'The file is encrypted, matches its recorded hash, and decrypts to a complete dump'
name=$(sql "SELECT file_name FROM backup_run WHERE status = 'succeeded' ORDER BY started_at DESC LIMIT 1")
expected=$(sql "SELECT sha256 FROM backup_run WHERE file_name = '$name'")
$COMPOSE run --rm --no-deps -T --entrypoint cat backup "/backups/$name" >"$work/backup.gpg"
[ "$(sha256sum "$work/backup.gpg" | cut -d' ' -f1)" = "$expected" ] || fail 'the file does not match its recorded SHA-256'
[ "$(head -c 5 "$work/backup.gpg")" != PGDMP ] || fail 'the file is not encrypted'
gpg --batch --quiet --decrypt "$work/backup.gpg" >"$work/backup.dump"
[ "$(head -c 5 "$work/backup.dump")" = PGDMP ] || fail 'it does not decrypt to a pg_dump archive'
$COMPOSE run --rm --no-deps -T --entrypoint pg_restore backup --list <"$work/backup.dump" >"$work/toc"
for table in audit_event sale stock_movement attachment backup_run; do
  grep -q "TABLE DATA public $table " "$work/toc" || fail "the dump has no data for $table"
done

say 'Status lists the runs'
backup status

say 'Backup checks passed'
