#!/usr/bin/env bash
# Checks the backup service on the running production stack (#151, docs/backup.md, docs/restore.md); CI runs it
# after the E2E journeys, so the database holds their data. Uses a throwaway GPG key, never a real one. Ends by
# restoring onto a second, empty stack (`pmsnew`) as a new server would.
#   COMPOSE="docker compose -f deploy/compose.yml --env-file deploy/.env" e2e/backup-check.sh
set -euo pipefail

COMPOSE=${COMPOSE:-docker compose -f deploy/compose.yml --env-file deploy/.env}
NEW="docker compose -p pmsnew -f deploy/compose.yml --env-file deploy/.env"
PASSPHRASE='backup-check passphrase'
KEY_DIR=deploy/backup-key
work=$(mktemp -d)
export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
trap 'rm -rf "$work"; rm -f "$KEY_DIR/public-key.asc"; $NEW down -v >/dev/null 2>&1 || true' EXIT

say() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }
backup() { $COMPOSE run --rm --no-deps -T backup "$@"; }
sql() { $COMPOSE exec -T postgres psql -U pms -d pms -tAXc "$1"; }
newsql() { $NEW exec -T postgres psql -U pms -d pms -tAXc "$1"; }
gpgp() { gpg --batch --pinentry-mode loopback --passphrase "$PASSPHRASE" "$@"; }

say 'The backup service reports that it runs, with the space on both disks, and the daily jobs record their runs (#155)'
sql "SELECT checked_at > now() - interval '5 minutes' AND backup_total_bytes > 0 AND database_total_bytes > 0
     FROM backup_service_status" | grep -qx t || fail 'no recent heartbeat with both disks from the backup service'
[ "$(sql "SELECT count(*) FROM daily_job_status WHERE last_succeeded_at IS NOT NULL")" = 2 ] ||
  fail 'the daily jobs did not record a successful run'

# The nightly loop would race these runs for the backup lock.
$COMPOSE stop backup >/dev/null
[ -w "$KEY_DIR" ] || fail "$KEY_DIR is missing or not writable (it is kept in the repository)"
rm -f "$KEY_DIR/public-key.asc"

say 'Without a public key a backup fails, is recorded as failed and leaves no file'
if backup run >"$work/out" 2>&1; then cat "$work/out"; fail 'a backup without a key succeeded'; fi
grep -q 'No backup public key' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }
[ "$(sql "SELECT status FROM backup_run ORDER BY started_at DESC LIMIT 1")" = failed ] || fail 'the run was not recorded as failed'

say 'A private key on the server is refused'
gpgp --quick-gen-key 'PMS backup check <backup-check@example.invalid>' rsa3072 encr never 2>/dev/null
gpgp --armor --export-secret-keys >"$KEY_DIR/public-key.asc"
if backup run >"$work/out" 2>&1; then fail 'a private key was accepted'; fi
grep -q 'PRIVATE key' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }

gpg --armor --export >"$KEY_DIR/public-key.asc"

# A prescription scan, so the restores below must bring attachments back byte for byte.
sql "INSERT INTO attachment (owner_type, owner_id, file_name, media_type, byte_size, sha256, content)
     SELECT 'prescription', uuidv7(), 'backup-check.png', 'image/png', octet_length(b), encode(sha256(b), 'hex'), b
     FROM (SELECT decode(repeat(md5(random()::text), 64), 'hex') AS b) x" >/dev/null

say 'A backup restored as a test: the audit chain and the stock ledger of the copy are verified'
backup run --restore-test | tee "$work/out"
grep -q 'restored as a test: audit chain intact, stock ledger sound, attachments intact' "$work/out" || fail 'no restore test'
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
gpgp --quiet --decrypt "$work/backup.gpg" >"$work/backup.dump"
[ "$(head -c 5 "$work/backup.dump")" = PGDMP ] || fail 'it does not decrypt to a pg_dump archive'
$COMPOSE run --rm --no-deps -T --entrypoint pg_restore backup --list <"$work/backup.dump" >"$work/toc"
for table in audit_event sale stock_movement attachment backup_run; do
  grep -q "TABLE DATA public $table " "$work/toc" || fail "the dump has no data for $table"
done

say 'The configuration archive holds deploy/.env and Caddy'"'"'s certificate authority, encrypted'
$COMPOSE run --rm --no-deps -T --entrypoint cat backup /backups/pms-config-latest.tar.gpg >"$work/config.gpg"
! grep -q POSTGRES_PASSWORD "$work/config.gpg" || fail 'the configuration archive is not encrypted'
gpgp --quiet --decrypt "$work/config.gpg" | tar -t >"$work/config.list"
grep -qx env "$work/config.list" || fail 'the archive has no deploy/.env'
grep -q '^caddy-data/caddy/pki/authorities/local/root.key$' "$work/config.list" || fail 'the archive has no Caddy root key'

say 'Status lists the runs'
backup status

say 'A new server: an empty stack, set up by its first start (migrations), holds no pharmacy'
$NEW up -d --wait postgres >/dev/null 2>&1
$NEW run --rm migrate >/dev/null 2>&1
[ "$(newsql "SELECT count(*) FROM organization")" = 0 ] || fail 'the new stack is not empty'
mkdir "$work/restore"
cp "$work/backup.gpg" "$work/restore/backup.dump.gpg"
gpgp --armor --export-secret-keys >"$work/restore/private-key.asc"
printf '%s\n' "$PASSPHRASE" >"$work/restore/passphrase"
printf 'wrong passphrase\n' >"$work/restore/wrong"
restore() { $NEW run --rm --no-deps -T -v "$work/restore:/restore:ro" backup restore /restore/backup.dump.gpg --private-key /restore/private-key.asc "$@"; }

say 'A wrong passphrase is refused before the database is touched'
if restore --passphrase-file /restore/wrong >"$work/out" 2>&1; then cat "$work/out"; fail 'a wrong passphrase was accepted'; fi
[ "$(newsql "SELECT to_regclass('public.organization') IS NOT NULL")" = t ] || fail 'the database was changed'

say 'The backup is restored and verified'
restore --passphrase-file /restore/passphrase | tee "$work/out"
grep -q 'Restore complete: audit chain intact, stock ledger sound, attachments intact' "$work/out" || fail 'restore not verified'
$NEW run --rm migrate >/dev/null 2>&1

say 'The restored pharmacy matches the original, and the API'"'"'s own user can work on it'
for q in "SELECT count(*) FROM sale" "SELECT count(*) FROM audit_event" "SELECT string_agg(sha256, ',' ORDER BY id) FROM attachment" \
         "SELECT string_agg(encode(sha256(content), 'hex'), ',' ORDER BY id) FROM attachment" "SELECT name_en FROM organization"; do
  [ "$(newsql "$q")" = "$(sql "$q")" ] || fail "the restored copy differs: $q"
done
$NEW run --rm --no-deps -T api node api/dist/audit-verify.mjs
$NEW run --rm --no-deps -T api node api/dist/ledger-check.mjs

say 'Restoring over a pharmacy is refused without --replace'
if restore --passphrase-file /restore/passphrase >"$work/out" 2>&1; then fail 'a pharmacy was overwritten unasked'; fi
grep -q 'already holds a pharmacy' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }

say 'Backup checks passed'
