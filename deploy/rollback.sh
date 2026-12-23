#!/usr/bin/env bash
# Rolls the last upgrade back (#155, docs/upgrade.md): the previous version, with the database restored from the
# backup that deploy/upgrade.sh made just before it migrated. Everything recorded after that backup is lost.
#
#   deploy/rollback.sh --private-key <file> [--passphrase-file <file>]
#
# The owner brings the private key (docs/key-custody-record.md); it is read from the folder it is in, mounted
# read-only, and never copied onto the server.
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE=(docker compose -f deploy/compose.yml --env-file deploy/.env)
HISTORY=deploy/upgrade-history.log
LAST=deploy/upgrade-last

say() { printf '\n== %s\n' "$*"; }
stop() {
  printf '\nROLLBACK STOPPED: %s\n' "$*" >&2
  exit 1
}

key='' passphrase=''
while [ $# -gt 0 ]; do
  case "$1" in
    --private-key) key=${2:-}; shift 2 ;;
    --passphrase-file) passphrase=${2:-}; shift 2 ;;
    *) stop "unknown option $1" ;;
  esac
done
[ -f "$key" ] || stop 'give the owner'"'"'s private key: deploy/rollback.sh --private-key <file>'
[ -z "$passphrase" ] || [ -f "$passphrase" ] || stop "no passphrase file at $passphrase"
[ -f "$LAST" ] || stop 'no upgrade to roll back (deploy/upgrade-last is missing)'
docker image inspect pms:previous pms-backup:previous >/dev/null 2>&1 || stop 'the previous images are gone'
from=$(sed -n 1p "$LAST")
backup=$(sed -n 2p "$LAST")
current=$(git rev-parse HEAD)

say "Rolling back to ${from:0:12}, restoring $backup"
echo 'Every sale, receipt and change recorded since that backup will be lost.'
if [ "${ROLLBACK_CONFIRM:-}" != REPLACE ]; then
  read -r -p 'Type REPLACE to continue: ' typed
  [ "$typed" = REPLACE ] || stop 'not confirmed; nothing was changed'
fi

say 'Stopping the API and the backup service'
"${COMPOSE[@]}" stop api backup

say 'Putting the previous version back'
docker tag pms:previous pms:local
docker tag pms-backup:previous pms-backup:local
git checkout --quiet "$from"

say "Restoring $backup (decrypted, restored in one transaction, then verified)"
keydir=$(cd "$(dirname "$key")" && pwd)
args=(restore "$backup" --private-key "/restore/key/$(basename "$key")" --replace --confirm-replace)
mounts=(-v "$keydir:/restore/key:ro")
if [ -n "$passphrase" ]; then
  mounts+=(-v "$(cd "$(dirname "$passphrase")" && pwd):/restore/pass:ro")
  args+=(--passphrase-file "/restore/pass/$(basename "$passphrase")")
fi
tty=()
[ -t 0 ] || tty=(-T)
if ! "${COMPOSE[@]}" run --rm --no-deps "${tty[@]}" "${mounts[@]}" backup "${args[@]}"; then
  printf '%s  %s -> %s  rollback restore failed\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${current:0:12}" "${from:0:12}" >>"$HISTORY"
  stop "the restore failed; the API stays stopped. Follow docs/restore.md with $backup"
fi

say 'Starting the previous version'
"${COMPOSE[@]}" up -d --wait
rm -f "$LAST"
printf '%s  %s -> %s  rolled back; restored %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${current:0:12}" "${from:0:12}" "$backup" >>"$HISTORY"
say "Rolled back to ${from:0:12} with $backup"
