#!/bin/sh
# PostgreSQL's archive_command (#188, CA-11, docs/backup.md): encrypts one finished WAL segment to the owner's public
# key, straight onto the backup disk, as /backups/wal/<system identifier>/<segment>.gpg. No unencrypted copy is
# written. PostgreSQL deletes its own copy only after this exits 0; until then it keeps the segment and tries again,
# so a missing key or a full disk loses nothing (the status page shows the failure).
#   archive_command = 'sh /etc/postgresql/pms/archive-wal.sh "%p" "%f"'   (deploy/compose.yml)
set -eu
segment_path=$1
segment_name=$2
key=${PMS_BACKUP_PUBLIC_KEY:-/backup-key/public-key.asc}
archive=${PMS_WAL_ARCHIVE:-/backups/wal}

# One folder per database cluster: a new cluster (after a restore from a dump) starts its segment names again.
cluster=$(pg_controldata "$PGDATA" | sed -n 's/^Database system identifier: *//p')
[ -n "$cluster" ] || { echo "archive-wal: no system identifier from pg_controldata" >&2; exit 1; }
folder=$archive/$cluster
target=$folder/$segment_name.gpg

[ -f "$key" ] || { echo "archive-wal: no backup public key at $key (docs/backup.md)" >&2; exit 1; }
if grep -q 'PRIVATE KEY BLOCK' "$key"; then
  echo "archive-wal: $key holds a PRIVATE key; only the public key belongs on the server (docs/backup.md)" >&2
  exit 1
fi
mkdir -p "$folder"

# Already archived (PostgreSQL asks again if it stopped before it saw the answer): the file is only ever given its
# name after it was written and flushed to disk, so it is whole.
[ -f "$target" ] && exit 0

home=$(mktemp -d)
trap 'rm -rf "$home"; rm -f "$target.partial"' EXIT
gpg --homedir "$home" --batch --yes --quiet --trust-model always --recipient-file "$key" \
  --output "$target.partial" --encrypt "$segment_path"
sync "$target.partial"
mv "$target.partial" "$target"
sync "$folder"
