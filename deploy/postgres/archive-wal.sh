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

# The SHA-256 of the unencrypted segment is kept beside it (<segment>.gpg.sha256), so a second request for a name
# that is already archived can be told apart: the same segment again (PostgreSQL asks again if it stopped before it
# saw the answer) succeeds; another segment under the same name fails, and archiving stops until someone looks. That
# happens when a point-in-time restore read a copy of the archive without the newest timeline's history and chose a
# timeline number already used (docs/restore.md); succeeding would leave the wrong segment in the archive unnoticed.
sum=$(sha256sum "$segment_path" | cut -d' ' -f1)
if [ -f "$target" ]; then
  # Archived before these sums were kept (#188 part 1): accepted as before.
  [ -f "$target.sha256" ] || exit 0
  [ "$(cat "$target.sha256")" = "$sum" ] && exit 0
  echo "archive-wal: $target is already archived with other content: two histories share a timeline (docs/restore.md)" >&2
  exit 1
fi

home=$(mktemp -d)
trap 'rm -rf "$home"; rm -f "$target.partial" "$target.sha256.partial"' EXIT
gpg --homedir "$home" --batch --yes --quiet --trust-model always --recipient-file "$key" \
  --output "$target.partial" --encrypt "$segment_path"
printf '%s\n' "$sum" >"$target.sha256.partial"
sync "$target.partial" "$target.sha256.partial"
# The sum first: a segment file is only ever named once its sum is in place.
mv "$target.sha256.partial" "$target.sha256"
mv "$target.partial" "$target"
sync "$folder"
