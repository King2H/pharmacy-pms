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

### 3. Choose where backups go: the second disk

- Backups must not sit only on the database's own disk.
- Mount the second disk (for example at `/mnt/backup`), make a folder for the backups, and set `BACKUP_DIR` in
  `deploy/.env`:

  ```bash
  sudo mkdir -p /mnt/backup/pms
  ```

  ```
  BACKUP_DIR=/mnt/backup/pms
  ```

- Without `BACKUP_DIR`, backups go to a Docker volume on the system disk. That is fine for a trial, but not for a
  pharmacy's real data.
- The weekly copy to the rotating USB drives, and the off-site copy, are part of the agreed recovery plan (revised
  review §9). Copy the newest `.dump.gpg` file and `pms-config-latest.tar.gpg`. Both are already encrypted.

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
| `run --rm --no-deps backup run --kind pre_upgrade` | Makes a backup before an upgrade. |
| `run --rm --no-deps backup status` | Lists the last 20 backups and how each ended. |
| `logs backup` | Shows what the nightly service did. |

A failed backup says why. The usual causes:

| What the error says | What to do |
|---|---|
| No backup public key | Step 2 was skipped. |
| holds a PRIVATE key | Remove that file from the server at once, then do step 2 with the public key. |
| No space left on device | The second disk is full. Lower the retention settings or use a larger disk. |
| Another backup is running | Wait and try again. Only one backup runs at a time. |

## Status page and banner

**System status** (Administration menu) is for whoever holds *Run and restore backups* (`backups.manage`): the
Owner and the Administrator by default (#155). It shows:

- the last successful backup, the last restore test and the most recent backups with how each ended;
- when the backup service last reported, and the free space on the backup disk and on the database's disk;
- when each daily job (expiry quarantine, low-stock check) last succeeded and failed, with the error;
- the off-site copy, which reads *not set up* until CA-11.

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
| A disk is nearly full | warning, critical | Under 10 % free, or under 5 %. The backup disk also counts as full when it has less room than the last backup took (critical) or twice that (warning) |

The off-site copy appears only on the page, without a banner. Nothing is sent by SMS or email yet.

## What is not covered yet

- **The restore drill on the site's hardware:** repeat [restore-drill.md](restore-drill.md) on the pharmacy's
  server, or one like it, before go-live.
- **CA-02 part 2:** the upgrade script that makes a verified `pre_upgrade` backup before it migrates, and the
  rollback (#155).
- **Alerts by SMS or email:** the banner is only seen by someone signed in.
- **CA-11:** continuous WAL archiving, which narrows what can be lost below one day, and the off-site network copy.
