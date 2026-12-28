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
# Waits up to $2 seconds (default 120) for a query to answer t.
waitfor() {
  local i
  for i in $(seq 1 "${2:-120}"); do [ "$(sql "$1")" = t ] && return 0; sleep 1; done
  return 1
}
files() { $COMPOSE run --rm --no-deps -T --entrypoint sh backup -c "$1"; }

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

say 'Without a public key WAL archiving fails, PostgreSQL keeps the WAL, and a base backup is refused (#188)'
[ "$(sql "SHOW archive_mode")" = on ] || fail 'WAL archiving is not on'
sql "SELECT pg_switch_wal()" >/dev/null
waitfor "SELECT last_failed_time IS NOT NULL AND last_failed_time > coalesce(last_archived_time, '-infinity')
         FROM pg_stat_archiver" 30 || fail 'archiving without a key did not fail'
if backup base >"$work/out" 2>&1; then cat "$work/out"; fail 'a base backup without a key succeeded'; fi
grep -q 'No backup public key' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }
[ "$(sql "SELECT status FROM base_backup_run ORDER BY started_at DESC LIMIT 1")" = failed ] ||
  fail 'the base backup was not recorded as failed'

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

say 'With the key, PostgreSQL archives the WAL it kept, each segment encrypted on the backup disk (#188)'
cluster=$(sql "SELECT system_identifier FROM pg_control_system()")
segment=$(sql "SELECT pg_walfile_name(pg_current_wal_lsn())")
sql "SELECT pg_switch_wal()" >/dev/null
waitfor "SELECT last_archived_wal >= '$segment' AND last_archived_time > coalesce(last_failed_time, '-infinity')
         FROM pg_stat_archiver" || fail "segment $segment was not archived"
files "ls -A /backups/wal/$cluster" >"$work/wal"
grep -qx "$segment.gpg" "$work/wal" || fail "no encrypted file for $segment"
! grep -Eqv '\.gpg(\.sha256)?$' "$work/wal" || fail 'the WAL folder holds an unencrypted or partial file'
[ "$(files "stat -c '%U %a' /backups/wal /backups/wal/$cluster")" = "$(printf 'postgres 700\npostgres 700')" ] ||
  fail 'the WAL archive is not private to PostgreSQL'
files "cat /backups/wal/$cluster/$segment.gpg" >"$work/wal.gpg"
gpgp --quiet --decrypt "$work/wal.gpg" >"$work/wal.segment"
[ "$(stat -c %s "$work/wal.segment")" = 16777216 ] || fail 'the segment does not decrypt to 16 MB of WAL'
[ "$(files "cat /backups/wal/$cluster/$segment.gpg.sha256")" = "$(sha256sum "$work/wal.segment" | cut -d' ' -f1)" ] ||
  fail 'the recorded SHA-256 does not match the segment'

say 'A segment archived again is accepted; another segment under the same name is refused'
archive() { $COMPOSE exec -T -u postgres postgres sh /etc/postgresql/pms/archive-wal.sh "$1" "$segment"; }
$COMPOSE exec -T -u postgres postgres sh -c 'cat > /tmp/same.wal' <"$work/wal.segment"
archive /tmp/same.wal || fail 'the same segment, archived again, was refused'
{ printf 'X'; tail -c +2 "$work/wal.segment"; } | $COMPOSE exec -T -u postgres postgres sh -c 'cat > /tmp/other.wal'
if archive /tmp/other.wal 2>"$work/out"; then fail 'another segment under an archived name was accepted'; fi
grep -q 'already archived with other content' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }
$COMPOSE exec -T postgres rm -f /tmp/same.wal /tmp/other.wal

say 'A base backup is written, read back in full, and decrypts to a data directory with its backup label'
backup base | tee "$work/out"
grep -q '^Base backup written: .*read back in full' "$work/out" || fail 'no base backup'
first=$(sql "SELECT file_name FROM base_backup_run WHERE status = 'succeeded' ORDER BY started_at DESC LIMIT 1")
first_wal=$(sql "SELECT start_wal FROM base_backup_run WHERE file_name = '$first'")
files "cat /backups/$first" >"$work/base.gpg"
[ "$(sha256sum "$work/base.gpg" | cut -d' ' -f1)" = "$(sql "SELECT sha256 FROM base_backup_run WHERE file_name = '$first'")" ] ||
  fail 'the base backup does not match its recorded SHA-256'
gpgp --quiet --decrypt "$work/base.gpg" | tar -x -O backup_label >"$work/label"
grep -q "^START WAL LOCATION: .* (file $first_wal)\$" "$work/label" || fail 'the backup label does not name its first segment'
files "test -f /backups/wal/$cluster/$first_wal.gpg" || fail 'the first segment the base backup needs is not archived'

say 'A newer base backup with BACKUP_KEEP_BASE=1 removes the older one and the WAL only it needed'
sleep 1 # file names are per second
$COMPOSE run --rm --no-deps -T -e BACKUP_KEEP_BASE=1 backup base | tee "$work/out"
second_wal=$(sql "SELECT start_wal FROM base_backup_run WHERE status = 'succeeded' ORDER BY started_at DESC LIMIT 1")
files "ls -A /backups" >"$work/files"
[ "$(grep -c -- '-base-.*\.tar\.gpg$' "$work/files")" = 1 ] && ! grep -qx "$first" "$work/files" ||
  fail 'the older base backup was not removed'
! grep -q '\.partial$' "$work/files" || fail 'a partial file was left behind'
files "ls -A /backups/wal/$cluster" >"$work/wal"
while read -r name; do
  case $name in *.history.gpg*) continue ;; esac
  [[ ! ${name:0:24} < $second_wal ]] || fail "WAL $name, older than the kept base backup, was not removed"
done <"$work/wal"
grep -qx "$second_wal.gpg" "$work/wal" || fail 'the kept base backup lost its first segment'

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
