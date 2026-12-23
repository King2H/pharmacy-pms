#!/usr/bin/env bash
# The restore drill (#151 Part 3, docs/restore-drill.md): loads the agreed synthetic volume into a fresh stack,
# backs it up, destroys the stack with its volumes and its deploy/.env, then recovers it by following
# docs/restore.md step by step, timing each step, and checks the result. Writes a results table (DRILL_OUT).
#
# It DESTROYS the `pms` Compose stack on this machine, volumes included: run it only on a drill machine.
#   DRILL_CONFIRM=destroy e2e/restore-drill.sh
# Needs the images built (pms:local, pms-backup:local), deploy/.env, Docker, gpg, curl and Node 24.
# Volume: DRILL_SALES, DRILL_PRODUCTS, DRILL_PATIENTS, DRILL_PRESCRIPTIONS, DRILL_SCAN_KB (e2e/drill/generate.ts).
set -euo pipefail

[ "${DRILL_CONFIRM:-}" = destroy ] || { echo 'This destroys the pms stack and its data. Set DRILL_CONFIRM=destroy.' >&2; exit 2; }
COMPOSE="docker compose -f deploy/compose.yml --env-file deploy/.env"
PASSPHRASE='restore drill passphrase'
work=$(mktemp -d)
usb="$work/usb"          # what the drill carries from the lost server: the backup files and the private key
old="$work/old-server"   # what the old server had, kept only to compare with the restored one
mkdir -p "$usb" "$old"
export GNUPGHOME="$work/owner-gnupg"
mkdir -m 700 "$GNUPGHOME"
DRILL_OUT=${DRILL_OUT:-$work/results.md}
cleanup() {
  [ -f deploy/.env ] || cp "$old/env" deploy/.env 2>/dev/null || true
  rm -f deploy/backup-key/public-key.asc
  rm -rf "$usb" "$GNUPGHOME" "$work/restore-gnupg"
}
trap cleanup EXIT

# `down -v` keeps a volume Compose did not create, such as Caddy's after a restore (docs/restore.md step 2).
destroy() {
  $COMPOSE down -v --remove-orphans >/dev/null 2>&1
  docker volume ls -q --filter name='^pms_' | xargs -r docker volume rm >/dev/null
}
say() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }
sql() { $COMPOSE exec -T postgres psql -U pms -d pms -tAXc "$1"; }
now() { date +%s.%N; }
secs() { awk -v a="$1" -v b="$2" 'BEGIN { printf "%.0f", b - a }'; }
row() { printf '| %s | %s |\n' "$1" "$2" >>"$work/rows"; }
gen() { NODE_EXTRA_CA_CERTS="$1" node e2e/drill/generate.ts "${@:2}"; }
counts() {
  sql "SELECT json_build_object(
         'sales', (SELECT count(*) FROM sale), 'saleLines', (SELECT count(*) FROM sale_line),
         'patients', (SELECT count(*) FROM patient), 'prescriptions', (SELECT count(*) FROM prescription),
         'attachments', (SELECT count(*) FROM attachment), 'stockMovements', (SELECT count(*) FROM stock_movement),
         'auditEvents', (SELECT count(*) FROM audit_event), 'lastSale', (SELECT max(number) FROM sale))"
}
: >"$work/rows"

say 'The old server: a fresh stack, a pharmacy, the owner'"'"'s backup key'
destroy
$COMPOSE up -d --wait >/dev/null 2>&1
$COMPOSE exec -T api sh -c 'cat > /tmp/setup.json && node api/dist/setup.mjs /tmp/setup.json' <docs/setup.example.json
otp=$($COMPOSE exec -T api node api/dist/create-admin.mjs admin 'Drill Administrator' | sed -n 's/.*One-time password: \(\S*\).*/\1/p')
gpg --batch --pinentry-mode loopback --passphrase "$PASSPHRASE" --quick-gen-key 'PMS restore drill <drill@example.invalid>' rsa3072 encr never 2>/dev/null
gpg --armor --export >deploy/backup-key/public-key.asc
# The counter PCs' trust store: they trust the old server's certificate authority, and must not need a new one.
docker run --rm -v pms_caddy-data:/data:ro postgres:18 cat /data/caddy/pki/authorities/local/root.crt >"$old/root.crt"
$COMPOSE stop backup >/dev/null 2>&1 # no nightly run racing the drill's

say 'Loading the agreed volume through the API'
t=$(now)
DRILL_ADMIN_PASSWORD=$otp gen "$old/root.crt" load
row 'Loading the synthetic volume (not part of the restore)' "$(secs "$t" "$(now)") s"

say 'The backup (B1), as the nightly run makes it'
# The report signs in and reads a prescription, which is audited: it goes first, the counts just before the backup.
gen "$old/root.crt" report >"$old/report.json"
counts | tee "$old/counts.json"
row 'Database size' "$(sql "SELECT pg_size_pretty(pg_database_size('pms'))")"
t=$(now)
$COMPOSE run --rm --no-deps -T backup run | tee "$work/backup.out"
row 'Backup duration (B1, encrypted and read back)' "$(secs "$t" "$(now)") s"
backup_at=$(now)
name=$(sql "SELECT file_name FROM backup_run WHERE status = 'succeeded' ORDER BY started_at DESC LIMIT 1")
$COMPOSE run --rm --no-deps -T --entrypoint cat backup "/backups/$name" >"$usb/$name"
$COMPOSE run --rm --no-deps -T --entrypoint cat backup /backups/pms-config-latest.tar.gpg >"$usb/pms-config-latest.tar.gpg"
gpg --batch --pinentry-mode loopback --passphrase "$PASSPHRASE" --armor --export-secret-keys >"$usb/private-key.asc"
row 'Encrypted backup size' "$(du -h "$usb/$name" | cut -f1)"
row 'Dump size before encryption' "$(gpg --batch --quiet --pinentry-mode loopback --passphrase "$PASSPHRASE" --decrypt "$usb/$name" | wc -c | numfmt --to=iec)"

say 'Work after the backup, which a restore cannot bring back'
gen "$old/root.crt" sell | tee "$work/lost-sale"
lost=$(grep -o 'B01-SAL-[0-9-]*' "$work/lost-sale")

say 'The server is lost: the stack, its volumes and its deploy/.env are destroyed'
failed_at=$(now)
cp deploy/.env "$old/env"
destroy
rm deploy/.env deploy/backup-key/public-key.asc
[ -z "$(docker volume ls -q --filter name=pms_)" ] || fail 'volumes were left behind'

say 'Recovery, following docs/restore.md only'
start=$(now)
step() { row "Restore step: $1" "$(secs "$t" "$(now)") s"; t=$(now); }
t=$(now)
# 1. Unlock the configuration with the owner's private key (a separate keyring: the new server's).
export GNUPGHOME="$work/restore-gnupg"
mkdir -m 700 "$GNUPGHOME"
gpg --batch --pinentry-mode loopback --passphrase "$PASSPHRASE" --import "$usb/private-key.asc" 2>/dev/null
mkdir -m 700 "$usb/config"
gpg --batch --quiet --pinentry-mode loopback --passphrase "$PASSPHRASE" --decrypt "$usb/pms-config-latest.tar.gpg" | tar -x -C "$usb/config"
step '1. unlock the configuration'
# 2. Put the configuration in place.
cp "$usb/config/env" deploy/.env
gpg --armor --export >deploy/backup-key/public-key.asc
docker volume create pms_caddy-data >/dev/null
docker run --rm -v pms_caddy-data:/data -v "$usb/config/caddy-data:/src:ro" postgres:18 cp -a /src/. /data/
step '2. configuration in place'
# 3. An empty database only (the images are already on this machine; see the results' notes).
$COMPOSE run --rm migrate >/dev/null 2>&1
step '3. empty database'
# 4. Restore the database.
printf '%s\n' "$PASSPHRASE" >"$usb/passphrase"
$COMPOSE run --rm --no-deps -T -v "$usb:/restore:ro" backup restore "/restore/$name" \
  --private-key /restore/private-key.asc --passphrase-file /restore/passphrase | tee "$work/restore.out"
grep -q 'Restore complete' "$work/restore.out" || fail 'the restore did not complete'
step '4. restore and its checks'
# 5. Up to date, and everything started.
$COMPOSE run --rm migrate >/dev/null 2>&1
$COMPOSE up -d --wait >/dev/null 2>&1
step '5. migrations and start'
# 6. Checks before the pharmacy opens.
$COMPOSE exec -T api node api/dist/audit-verify.mjs
$COMPOSE exec -T api node api/dist/ledger-check.mjs
code=$(curl -s -o /dev/null -w '%{http_code}' --cacert "$old/root.crt" https://localhost/api/v1/auth/session) ||
  fail 'a counter PC that trusts the old certificate authority cannot connect'
[ "$code" = 401 ] || fail "unexpected answer from the restored server: $code"
counts | tee "$work/counts.json"
gen "$old/root.crt" report >"$work/report.json"
[ "$(sql "SELECT count(*) FROM sale WHERE number = '$lost'")" = 0 ] || fail 'the sale made after the backup came back'
step '6. checks (audit, ledger, counter PC trust, report)'
gen "$old/root.crt" sell | tee "$work/first-sale"
reused=$(grep -o 'B01-SAL-[0-9-]*' "$work/first-sale")
step '7. first sale'
rto=$(secs "$start" "$(now)")

say 'Comparing the restored pharmacy with the old server at the time of the backup'
node -e '
  const fs = require("node:fs");
  const [before, after, reportBefore, reportAfter] = process.argv.slice(1).map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error(what, a, b); process.exit(1); } };
  same(before, after, "row counts");
  same(reportBefore.day, reportAfter.day, "day report");
  same(reportBefore.scan, reportAfter.scan, "prescription scan");
  console.log("Row counts, the day report and the prescription scan match.");
' "$old/counts.json" "$work/counts.json" "$old/report.json" "$work/report.json"
cmp -s "$usb/config/env" "$old/env" || fail 'the restored deploy/.env differs'

{
  echo "# Restore drill results ($(date -u +%Y-%m-%dT%H:%MZ))"
  echo
  echo "Volume: $(cat "$old/counts.json")"
  echo
  echo "Machine: $(nproc) CPUs, $(free -g | awk '/Mem:/ {print $2}') GB memory, $(. /etc/os-release && echo "$PRETTY_NAME"), Docker $(docker version -f '{{.Server.Version}}')"
  echo
  echo '| Measure | Result |'
  echo '|---|---|'
  cat "$work/rows"
  echo "| **Measured RTO** (start of docs/restore.md to the first sale) | **$rto s** |"
  echo "| Measured RPO (backup to failure; everything after it was lost) | $(secs "$backup_at" "$failed_at") s: the sale $lost was lost, as expected |"
  echo "| Number of the first sale after the restore | $reused (the lost sale had $lost) |"
  echo
  echo 'Checks: restore checks (audit chain, stock ledger, attachments), audit-verify and ledger-check as the API user,'
  echo 'row counts, the day report and a prescription scan identical to the old server at the backup, deploy/.env'
  echo 'identical, a counter PC trusting the old certificate authority connects, and a new sale succeeds.'
} >"$DRILL_OUT"
say "Restore drill passed: RTO $rto s. Results: $DRILL_OUT"
cat "$DRILL_OUT"
