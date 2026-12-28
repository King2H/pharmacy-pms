#!/usr/bin/env bash
# Point-in-time restore on the production images (#188 part 2, docs/restore.md, docs/restore-drill.md). A pharmacy
# makes two known sales a few seconds apart, with WAL archiving on and a base backup taken. The server is then lost
# with its database; only the backup disk's files and the owner's private key remain. A new server is restored to a
# moment between the two sales: the first sale must be there and the second not, the audit chain and the stock
# ledger must be sound, the counter must sell again, and the restored database must be backed up on its new
# timeline. Prints the measured recovery time.
#
# It starts from an empty stack and deletes its data. Never run it on a pharmacy's server. Uses a throwaway GPG key.
#   PITR_CHECK_CONFIRM=yes e2e/pitr-check.sh
# As the drill (docs/restore-drill.md): PITR_VOLUME=full loads the agreed volume (about an hour) instead of a few
# rows, and PITR_SALE_GAP (seconds, default 2) spaces the two sales.
set -euo pipefail
cd "$(dirname "$0")/.."

[ "${PITR_CHECK_CONFIRM:-}" = yes ] || {
  echo 'This deletes the stack'"'"'s data. Run it only on a test machine, with PITR_CHECK_CONFIRM=yes.' >&2
  exit 2
}
COMPOSE=${COMPOSE:-docker compose -f deploy/compose.yml --env-file deploy/.env}
PASSPHRASE='pitr check passphrase'
KEY_DIR=deploy/backup-key
work=$(mktemp -d)
export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
trap 'rm -rf "$work"; rm -f "$KEY_DIR/public-key.asc"' EXIT

say() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }
sql() { $COMPOSE exec -T postgres psql -U pms -d pms -tAXc "$1"; }
gen() { NODE_EXTRA_CA_CERTS="$work/root.crt" DRILL_ADMIN_KEY_FILE="$work/admin.key" node e2e/drill/generate.ts "$@"; }
# The status page as the administrator reads it (#188 part 3): archiving on and working, a base backup of the
# timeline given ($1), and no archiving or base backup problem.
archiving_healthy() {
  gen status >"$work/status.json"
  node -e '
    const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const timeline = Number(process.argv[2]);
    const problems = s.problems.map((p) => p.code).filter((c) => /^(wal_archiving|base_backup)_/.test(c));
    const fail = (why) => { console.error(JSON.stringify(s, null, 1)); console.error(why); process.exit(1); };
    if (problems.length) fail(`archiving problems shown: ${problems}`);
    if (!s.archiving.enabled || s.archiving.failing || !s.archiving.lastArchivedWal) fail("archiving not working");
    if (s.baseBackups.timeline !== timeline) fail(`timeline ${s.baseBackups.timeline}, not ${timeline}`);
    if (!s.baseBackups.lastSucceededAt) fail("no base backup of this timeline shown");
    console.log(`Status: archiving on, last segment ${s.archiving.lastArchivedWal}; timeline ${timeline}, base backup ${s.baseBackups.lastSucceededAt}; no banner about either.`);
  ' "$work/status.json" "$1"
}
gpgp() { gpg --batch --pinentry-mode loopback --passphrase "$PASSPHRASE" "$@"; }
backup() { $COMPOSE run --rm --no-deps -T backup "$@"; }
recover() { $COMPOSE run --rm -T -v "$work/usb:/restore:ro" recover "$@" --from /restore \
  --private-key /restore/private-key.asc --passphrase-file /restore/passphrase; }
waitfor() {
  local i
  for i in $(seq 1 "${2:-120}"); do [ "$(sql "$1")" = t ] && return 0; sleep 1; done
  return 1
}
# Forces the current WAL segment out and waits until it is archived.
archive_now() {
  local segment
  segment=$(sql "SELECT pg_walfile_name(pg_current_wal_lsn())")
  sql "SELECT pg_switch_wal()" >/dev/null
  waitfor "SELECT last_archived_wal >= '$segment' FROM pg_stat_archiver" || fail "segment $segment was not archived"
}
sale_number() { sed -n 's/^Sale \([^:]*\):.*/\1/p'; }

say 'A pharmacy, with products in stock, WAL archiving and a base backup'
gpgp --quick-gen-key 'PMS PITR check <pitr-check@example.invalid>' rsa3072 encr never 2>/dev/null
gpg --armor --export >"$KEY_DIR/public-key.asc"
$COMPOSE down -v --remove-orphans >/dev/null 2>&1
$COMPOSE up -d --wait >/dev/null 2>&1 || fail 'the stack did not start'
$COMPOSE exec -T api sh -c 'cat > /tmp/setup.json && node api/dist/setup.mjs /tmp/setup.json' <docs/setup.example.json >/dev/null
otp=$($COMPOSE exec -T api node api/dist/create-admin.mjs admin 'PITR Check Administrator' |
  sed -n 's/.*One-time password: \(\S*\).*/\1/p')
docker run --rm -v pms_caddy-data:/data:ro postgres:18 cat /data/caddy/pki/authorities/local/root.crt >"$work/root.crt"
if [ "${PITR_VOLUME:-small}" != full ]; then
  export DRILL_PRODUCTS=20 DRILL_SALES=20 DRILL_PATIENTS=5 DRILL_PRESCRIPTIONS=2 DRILL_SCAN_KB=20
fi
DRILL_ADMIN_PASSWORD=$otp gen load >/dev/null
# The backup service would race these commands for the backup lock.
$COMPOSE stop backup >/dev/null
archive_now
base_from=$(date +%s)
backup base | tee "$work/out"
base_secs=$(($(date +%s) - base_from))
grep -q '^Base backup written' "$work/out" || fail 'no base backup'
base_size=$(sed -n 's/^Base backup written: [^ ]* (\([0-9.]* MB\).*/\1/p' "$work/out")
say 'The status page shows archiving working and the base backup, without a banner about either (#188 part 3)'
archiving_healthy 1 || fail 'the status page does not show archiving working'
before_base=$(sql "SELECT to_char((started_at - interval '1 hour') AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
                   FROM base_backup_run WHERE status = 'succeeded' ORDER BY started_at DESC LIMIT 1")

say 'Two known sales, a few seconds apart; the moment to restore to lies between them'
gen sell | tee "$work/sale-a"
first=$(sale_number <"$work/sale-a")
sleep $((${PITR_SALE_GAP:-2} / 2))
target=$(sql "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
sleep $((${PITR_SALE_GAP:-2} - ${PITR_SALE_GAP:-2} / 2))
gen sell | tee "$work/sale-b"
second=$(sale_number <"$work/sale-b")
[ -n "$first" ] && [ -n "$second" ] && [ "$first" != "$second" ] || fail 'the two sales were not recorded'
echo "Restore to $target: after sale $first, before sale $second."
archive_now
sales_at_target=$(sql "SELECT count(*) FROM sale WHERE number <> '$second'")

say 'The server is lost with its database; the backup disk and the owner'"'"'s private key remain'
mkdir -m 700 "$work/usb"
$COMPOSE run --rm --no-deps -T --entrypoint sh backup -c 'cd /backups && tar -cf - pms-*-base-*.tar.gpg wal' |
  tar -xf - -C "$work/usb"
gpgp --armor --export-secret-keys >"$work/usb/private-key.asc"
printf '%s\n' "$PASSPHRASE" >"$work/usb/passphrase"
$COMPOSE down -v --remove-orphans >/dev/null 2>&1
docker volume ls -q --filter name='^pms_' | xargs -r docker volume rm >/dev/null

say 'A time before the oldest base backup is refused, and nothing is written'
if recover --to "$before_base" >"$work/out" 2>&1; then
  cat "$work/out"
  fail 'a time before the base backup was accepted'
fi
grep -q 'No base backup' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }
[ -z "$($COMPOSE run --rm --no-deps -T --entrypoint ls backup -A /database)" ] || fail 'the database volume was written'

say 'The new server is restored to that moment (docs/restore.md, "Restore to a moment")'
started=$(date +%s)
recover --to "$target" | tee "$work/out"
recover_line=$(grep 'Recovery complete' "$work/out")
grep -q '^.* Recovery complete .*audit chain intact, stock ledger sound, attachments intact' "$work/out" ||
  fail 'the recovery was not completed and verified'
grep -q 'now on timeline 2' "$work/out" || fail 'the recovered database is not on a new timeline'

say 'Run again over the restored database without --replace, it is refused'
if recover --to latest >"$work/out" 2>&1; then fail 'a database was overwritten unasked'; fi
grep -q 'already holds a database' "$work/out" || { cat "$work/out"; fail 'unexpected message'; }

say 'Brought up to date and started'
$COMPOSE run --rm migrate >/dev/null 2>&1 || fail 'migrate failed'
$COMPOSE up -d --wait >/dev/null 2>&1 || fail 'the stack did not start'

say 'The first sale is there, the second is not, and the rest is as it was at that moment'
[ "$(sql "SELECT count(*) FROM sale WHERE number = '$first'")" = 1 ] || fail "sale $first is missing"
[ "$(sql "SELECT count(*) FROM sale WHERE number = '$second'")" = 0 ] || fail "sale $second, made after the moment, is there"
[ "$(sql "SELECT count(*) FROM sale")" = "$sales_at_target" ] || fail 'the restored database has other sales than at that moment'
$COMPOSE exec -T api node api/dist/audit-verify.mjs
$COMPOSE exec -T api node api/dist/ledger-check.mjs

say 'The counter sells again'
# This check does not restore the configuration archive (docs/restore.md step 2; e2e/backup-check.sh covers it), so
# the new server's Caddy made a certificate authority of its own.
docker run --rm -v pms_caddy-data:/data:ro postgres:18 cat /data/caddy/pki/authorities/local/root.crt >"$work/root.crt"
gen sell
rto=$(($(date +%s) - started))

say 'The backup service takes a base backup of the new timeline, and archives its history'
cluster=$(sql "SELECT system_identifier FROM pg_control_system()")
waitfor "SELECT EXISTS (SELECT 1 FROM base_backup_run WHERE status = 'succeeded' AND start_wal LIKE '00000002%')" 300 ||
  fail 'no base backup on the new timeline'
$COMPOSE run --rm --no-deps -T --entrypoint ls backup "/backups/wal/$cluster" >"$work/wal"
grep -qx '00000002.history.gpg' "$work/wal" || fail 'the new timeline'"'"'s history was not archived'
archiving_healthy 2 || fail 'the status page does not show the new timeline'"'"'s archiving and base backup'

say 'Point-in-time restore checks passed'
cat <<RESULTS
| Measure | Result |
|---|---|
| Sales in the database | $sales_at_target at the moment restored to |
| Base backup: copy, encryption and full read-back | ${base_secs} s, ${base_size} encrypted |
| Moment restored to | $target: after sale $first, before sale $second |
| Recovery command | $(sed -n 's/.*Recovery complete \(.*\): audit.*/\1/p' <<<"$recover_line") |
| **Measured RTO**, from the recovery command to the first sale | **${rto} s** |
RESULTS
