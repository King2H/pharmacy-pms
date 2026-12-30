# Backups

How a pharmacy's data is backed up (#151, Phase 1 §7.9 layer L1, revised review CA-01). The `backup` service in
`deploy/compose.yml` makes an encrypted, verified copy of the whole database every night. That includes
prescription and expense attachments, which are stored in the database (ADR-0017).

This guide covers backing up. Restoring onto a new server is in [restore.md](restore.md), and the drill that
proved it is in [restore-drill.md](restore-drill.md).

## How it works

- **Every night** at `BACKUP_TIME` (default 01:30, `Africa/Addis_Ababa`), the service runs PostgreSQL 18's own
  `pg_dump` as the database owner.
  - If the server was off at that time, the backup runs as soon as the service starts again.
  - If a backup fails, it is tried again 15 minutes later.
- **Encrypted on the way to disk.** The dump is streamed through GPG to the owner's **public** key.
  - No unencrypted copy is ever written.
  - The server cannot read its own backups: only the owner's private key, kept off the server, can.
- **Checked as it is written.** The same stream is read back in full by `pg_restore`. A dump that cannot be read is
  recorded as failed.
- **Restored as a test once a week.** The stream is restored into a scratch database. There, the audit chain
  (`audit-verify`) and the stock ledger (`ledger-check`) are verified, and then the scratch database is dropped.
- **Named only when everything succeeded.** The file is written as `….partial` and renamed only after every check
  has passed. A failed or interrupted backup leaves no file.
- **Recorded.** Every attempt is a row in `backup_run`: when, why, the outcome, the file, its size and SHA-256, how
  it was verified, and the error if it failed.
  - The rows are never deleted.
  - The API can read them (the [status page](#status-page-and-banner)) but cannot change them.
- **Configuration archived with it.** Every successful backup also replaces `pms-config-latest.tar.gpg`, encrypted
  the same way. It holds `deploy/.env` (with its passwords) and Caddy's data, whose certificate authority the counter
  PCs trust. A new server needs both to take over (restore.md).
- **Rotated.** The service keeps:
  - every backup from the last 14 days that have one;
  - the newest backup of each of the last 8 weeks and of the last 12 months.

  Only days, weeks and months that have a backup count, so a server that was off keeps its older copies. A
  backup made by hand never pushes out that night's.

Files are named `pms-<UTC time>-<kind>.dump.gpg`, for example `pms-20261222T223000Z-scheduled.dump.gpg`.

## Continuous WAL archiving and base backups (#188, CA-11)

The nightly dump can lose up to a day of sales. Continuous archiving narrows that to **at most 5 minutes**: with the
weekly base backup and the archived WAL, the database can be brought back to any moment since that base backup
(point-in-time restore: [restore.md](restore.md#instead-of-steps-3-and-4-restore-to-a-moment)).

- **WAL archiving.** PostgreSQL writes every change to its write-ahead log (WAL), in 16 MB segments. Each finished
  segment is handed to `deploy/postgres/archive-wal.sh`, which encrypts it to the owner's public key straight onto
  the backup disk, as `wal/<cluster>/<segment>.gpg`.
  - No unencrypted copy is written. The file gets its name only after it is written and flushed to disk.
  - Beside it, `<segment>.gpg.sha256` holds the SHA-256 of the unencrypted segment. Asked to archive a name that is
    already there, the script succeeds only for the same segment; another one is refused, and archiving stops until
    someone looks. That happens if a point-in-time restore read a copy of the archive that lacked the newest
    timeline, and so reused a timeline number.
  - `archive_timeout=5min` closes a segment at least every 5 minutes, even when the pharmacy is quiet.
  - PostgreSQL deletes its own copy of a segment only after the script succeeded. While archiving fails (no key, a
    full or missing backup disk) nothing is lost, but the WAL piles up on the database's disk: fix it the same day.
    The postgres service's log (`logs postgres`) says why, after `archive-wal:`.
  - `<cluster>` is PostgreSQL's system identifier. A database restored from a dump is a new cluster, whose segment
    names start again, so each cluster has its own folder.
  - The folder is owned by PostgreSQL's user (uid 999) and private to it; the backup service creates it.
- **A base backup once a week**, after that night's dump, and as soon as the cluster has none. It is a copy of the
  whole data directory, taken with `pg_basebackup` while the pharmacy works, and treated like a dump:
  - streamed through GPG to the public key, never written unencrypted;
  - read back in full as it is written, and its `backup_label` taken out of it;
  - named `pms-<UTC time>-base-<cluster>-<first WAL segment>.tar.gpg`, only when every part succeeded and that first
    segment is in the archive;
  - recorded in `base_backup_run`, never deleted, which the API can read but not change.
  - It is refused while archiving is off or failing, and stopped after 4 hours, so it never holds the backup lock
    all night.
  - It connects as the database owner over the stack's own network; `deploy/postgres/pg_hba.conf` adds that one
    replication rule to PostgreSQL's usual ones. No database port is published.
- **Pruned.** After each base backup, and with `rotate`, the service keeps the newest `BACKUP_KEEP_BASE` (default 2)
  base backups and the WAL from the first segment of the oldest one kept. A cluster's folder is removed once no kept
  base backup belongs to it. Timeline history files are always kept.

With the defaults, the archive holds one to two weeks of WAL. How much that is depends on the pharmacy's volume:
measure it on the pilot server (`du -sh` of the WAL folder) before sizing the backup disk.

## Set up (once, with the owner)

### 1. The owner's key pair: made on the owner's own computer, never on the server

```bash
gpg --quick-gen-key 'Pharmacy name backups <owner@example.com>' rsa4096 encr never
```

```bash
gpg --armor --export 'Pharmacy name backups' > public-key.asc
```

- **The private key and its passphrase are the only way to read the backups.** Lose them and every backup is
  unreadable; this cannot be recovered. Store this export on two USB drives, kept in two different places (for
  example, the owner's home and a bank safe):

  ```bash
  gpg --armor --export-secret-keys 'Pharmacy name backups' > private-key.asc
  ```

- Keep the passphrase on paper, apart from the drives.
- Record who holds what in the [key custody record](key-custody-record.md), and have the owner sign it.
- The service refuses to run if it finds a private key on the server.

### 2. Give the server the public key

Copy `public-key.asc` to the server as `deploy/backup-key/public-key.asc`. The folder is in `.gitignore`.

### 3. Choose where backups go

V1 runs on one PC (the owner's decision of 30 December 2026). The backups stay on that PC, and the weekly USB
rotation carries a copy away from the pharmacy. Choose the best of these that the PC allows:

| Where on the PC | Protects against | Does not protect against |
|---|---|---|
| **A second disk** in the same PC: internal, or an external USB disk that stays connected. **Recommended.** | Mistakes, a damaged database, a failed upgrade (restore, or restore to a moment), and **the system disk failing** | Theft, fire or flood of the PC: only the USB drive kept away covers these |
| **A folder on the system disk** (the default, without `BACKUP_DIR`). A second partition such as `D:` on the same physical disk is the same disk. | Mistakes, a damaged database, a failed upgrade | The system disk failing, and theft, fire or flood: the database and its backups go together |

Either way, the [weekly USB rotation](#the-usb-rotation-v1s-off-site-copy) is required: with backups on the system
disk, it is the only copy that survives the disk.

For a second disk, mount it (for example at `/mnt/backup`), make a folder for the backups, and set `BACKUP_DIR` in
`deploy/.env`:

  ```bash
  sudo mkdir -p /mnt/backup/pms
  ```

  ```
  BACKUP_DIR=/mnt/backup/pms
  ```

Without `BACKUP_DIR`, backups go to a Docker volume on the system disk (the second row above).

#### The USB rotation: V1's off-site copy

The agreed recovery plan (revised review §9) keeps a copy away from the pharmacy. In V1 that copy is the USB
rotation: two USB drives, one connected for the weekly copy and the other kept away from the premises (for example
at the owner's home), swapped every week. Copy the newest `.dump.gpg` file and `pms-config-latest.tar.gpg`; both are
already encrypted, so a lost drive gives away nothing without the owner's private key. A drive brought back restores
the pharmacy as of that week ([restore.md](restore.md)); a restore to a later moment needs the backup disk itself.

An automatic copy to a second site is planned for V2 (#188 part 4, deferred).

Optional settings in `deploy/.env`: `BACKUP_TIME`, `BACKUP_TIME_ZONE`, `BACKUP_KEEP_DAILY`,
`BACKUP_KEEP_WEEKLY` and `BACKUP_KEEP_MONTHLY`.

### 4. Start it and make the first backup

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build
```

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps backup run --restore-test
```

The last line it prints should end with `restored as a test: audit chain intact, stock ledger sound`.

## Everyday commands

The commands below start with `docker compose -f deploy/compose.yml --env-file deploy/.env`:

| Command | What it does |
|---|---|
| `run --rm --no-deps backup run` | Makes a backup now. Exits 1 if it failed. |
| `run --rm --no-deps backup run --restore-test` | Makes a backup now and restores it as a test. |
| `run --rm --no-deps backup run --kind pre_upgrade` | Makes a backup before an upgrade; `deploy/upgrade.sh` does it for you ([upgrade.md](upgrade.md)). |
| `run --rm --no-deps backup base` | Takes a base backup now (#188), then prunes. Exits 1 if it failed. |
| `run --rm --no-deps backup status` | Lists the last 20 backups and the last 5 base backups, and how each ended. |
| `run --rm --no-deps backup rotate` | Deletes the backups, base backups and WAL the retention no longer keeps. |
| `logs backup` | Shows what the nightly service did. |

A failed backup says why. The usual causes:

| What the error says | What to do |
|---|---|
| No backup public key | Step 2 was skipped. |
| holds a PRIVATE key | Remove that file from the server at once, then do step 2 with the public key. |
| No space left on device | The second disk is full. Lower the retention settings or use a larger disk. |
| Another backup is running | Wait and try again. Only one backup runs at a time. |
| WAL archiving is failing | Read `logs postgres` for `archive-wal:`; usually the key or the backup disk. `already archived with other content` means two histories share a timeline ([restore-drill.md](restore-drill.md), PITR finding 3): ask for help before anything else. |
| WAL archiving is off | `deploy/compose.yml` was changed: PostgreSQL must run with `archive_mode=on`. |

## Status page and banner

**System status** (Administration menu) is for whoever holds *Run and restore backups* (`backups.manage`): the
Owner and the Administrator by default (#155). It shows:

- the last successful backup, the last restore test and the most recent backups with how each ended;
- WAL archiving (#188): whether it is on, the last segment archived and how long ago, and the last failure; the
  timeline the database runs on; the last base backup of that timeline and the most recent base backups;
- when the backup service last reported, and the free space on the backup disk and on the database's disk;
- when each daily job (expiry quarantine, low-stock check) last succeeded and failed, with the error;
- the off-site copy, which reads *not set up*: in V1, the USB rotation is the off-site copy (step 3).

The service reports every minute, also while a backup runs. For that it mounts the database's volume read-only,
only to read the space left on its disk.

When something needs action, the same users see a banner at the top of every page, read again every five minutes:

| Banner | Level | When |
|---|---|---|
| No backup has ever succeeded | critical | No successful backup in `backup_run` |
| No successful backup for more than 26 hours | critical | The last successful backup started more than 26 hours ago |
| The backup service has not reported | critical | No report for more than 10 minutes |
| The last backup failed | warning | A failure since the last success |
| No restore test for more than 8 days | warning | The weekly restore test is overdue |
| A daily job failed | warning | Its last run failed |
| A daily job has not succeeded for more than 26 hours | warning | It has not run, or not succeeded |
| WAL archiving is failing | critical | PostgreSQL's last attempt to archive a segment failed (`pg_stat_archiver`). A restore to a moment would lose what came after. Read `logs postgres` for `archive-wal:`: usually the key or the backup disk ([Everyday commands](#everyday-commands)) |
| No WAL segment archived for more than 15 minutes | critical | Three times `archive_timeout`: the backup service's heartbeat writes every minute, so even a quiet pharmacy fills a segment every 5 minutes. Counted from the server's start when it has archived none since |
| No base backup of the database as it now runs | warning | None of this database, or none of its timeline since a restore to a moment. The service takes one within minutes; until then the database cannot be restored to a moment |
| The weekly base backup is overdue | warning | The last base backup started more than 8 days ago |
| A disk is nearly full | warning, critical | Under 10 % free, or under 5 %. The backup disk also counts as full when it has less room than the last backup took (critical) or twice that (warning) |

The off-site copy appears only on the page, without a banner. So does WAL archiving being off, which only a
database set up outside `deploy/compose.yml` can be, such as a developer's. Nothing is sent by SMS or email yet.

## What is not covered yet

- **The restore drill on the site's hardware:** repeat [restore-drill.md](restore-drill.md) on the pharmacy's
  server, or one like it, before go-live.
- **Alerts by SMS or email:** the banner is only seen by someone signed in.
- **An automatic off-site copy:** deferred to V2 by the owner (#188 part 4). In V1 the USB rotation is the
  off-site copy ([step 3](#the-usb-rotation-v1s-off-site-copy)).
