# Upgrading a pharmacy server

How a pharmacy server moves to a new version, and how it goes back if the new version is wrong (#155, revised
review CA-02, ADR-0005 §5).

Every step here runs on the production images in CI on every pull request (`e2e/upgrade-check.sh`). The check covers:

- an upgrade whose backup fails, which stops before migrating;
- an upgrade that goes through;
- a rollback that brings the previous version and its data back.

## The rule

**A pharmacy's database is never migrated without a backup from the last hour, made for the upgrade.** The rule is
kept in two places:

- `deploy/upgrade.sh` makes that backup itself, with the API stopped, and reads it back in full before it migrates.
- The migrate step, which runs on every start, refuses new migrations on a database that holds a pharmacy unless a
  `pre_upgrade` backup succeeded in the last hour. So `docker compose … up --build` after a `git pull` cannot
  migrate around it either. A restart with nothing new to migrate, a first install and the empty database of a
  restore are not affected.

## Before you start

- **Choose a quiet time.** The counters are unavailable from the start of the backup until the new version is
  healthy. That is the time of one backup (73 seconds for three years of sales in the [drill](restore-drill.md))
  plus the migrations and a restart.
- **Check the System status page.** The nightly backups and the backup service should be working
  ([backup.md](backup.md#status-page-and-banner)). The upgrade uses the same backup service.
- **Read the release notes** for the version, and note its tag, for example `v1.1.0`. A version can need a new line in
  `deploy/.env`: the one with two-step sign-in needs `MFA_KEY` ([two-step-sign-in.md](two-step-sign-in.md#upgrading-to-the-version-with-two-step-sign-in)).
- The private key is not needed to upgrade. It is needed only to roll back after the database has changed, so know
  where the owner keeps it ([key-custody-record.md](key-custody-record.md)).

## Upgrade

On the server, in the installation's folder:

```bash
git fetch --tags
```

```bash
deploy/upgrade.sh v1.1.0
```

It prints each step:

1. **Keeping the running version for a rollback.** The running images are tagged `pms:previous` and
   `pms-backup:previous`.
2. **Checking out and building the new version.** The pharmacy keeps working while it builds. If the build fails,
   nothing has changed.
3. **Stopping the API and the backup service.** The counters are unavailable from here.
4. **Backing up before the upgrade.** The backup is encrypted and read back in full. If it fails, the old version is
   started again with its database untouched, and the script stops. [backup.md](backup.md) lists why a backup
   fails.
5. **Migrating the database.** If the migration fails before changing anything, the old version is started again.
   If it fails part-way, the script stops with the API stopped and names the backup to roll back with.
6. **Starting the new version.** It waits until the API answers.

It ends with `Upgraded to v1.1.0` and the name of the pre-upgrade backup. Then:

- Sign in and make one sale (or open the counter), as after a restore.
- Check that the System status page shows the `pre_upgrade` backup.

Every upgrade and rollback is a line in `deploy/upgrade-history.log` on the server: when, from which version to
which, and how it ended. `deploy/upgrade-last` keeps what a rollback needs.

## Roll back

Roll back when the new version is wrong and cannot be fixed forward quickly. **Everything recorded after the
pre-upgrade backup is lost**: sales, receipts, stock changes. Decide early, and write down what was done in the
meantime, so it can be entered again.

The owner brings the private key, on a USB drive, as for a restore. Then:

```bash
deploy/rollback.sh --private-key /media/usb/private-key.asc
```

It asks you to type `REPLACE`, then:

1. stops the API and the backup service;
2. puts the previous version's images and checkout back;
3. restores the pre-upgrade backup over the database. The restore asks for the key's passphrase; the backup is
   restored in one transaction, and the audit chain, the stock ledger and the attachments are verified;
4. starts the previous version.

It ends with `Rolled back to …`. The private key is read from the USB drive, never copied onto the server; take
the drive away again. If the restore fails, the API stays stopped: follow [restore.md](restore.md) with the same
backup.

Rollback goes back one upgrade, to the version that ran just before it.

## If the migrate step refuses

`Not migrating: … no successful pre-upgrade backup from the last hour.` means new migrations met a pharmacy's
database without that backup, for example after `git pull` and `up --build`. Either:

- go back to the version you were on (`git checkout <previous version>`, then `up -d --build`), and upgrade with
  `deploy/upgrade.sh`; or
- make the backup now and start again:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps backup run --kind pre_upgrade
```

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env up -d
```

The same happens when an older backup is restored onto a newer version: the restored database needs the newer
migrations. Make the pre-upgrade backup of the restored database, then start.

Only when no backup can be made and the owner accepts the risk, `MIGRATE_WITHOUT_BACKUP=yes` in front of the
command lets the migration through. It says so in the log. Remove it again afterwards.

## Base images

Each version names the exact images it was tested with (#181). PostgreSQL 18 and Caddy 2 are pinned by digest in
`deploy/compose.yml`, and Node.js 24 and PostgreSQL 18 in the `Dockerfile`. A server therefore runs what CI ran,
however much later it is installed or rebuilt.

Security fixes to those images reach a pharmacy with a new version:

- Every week, Dependabot looks for a new digest of each tag and opens a pull request that moves the pin.
- CI tests the pull request like any other, and the owner reviews and merges it.
- The next release carries it, and `deploy/upgrade.sh` pulls the new images while it upgrades. A new PostgreSQL or
  Caddy image restarts that service while the counters are already stopped. PostgreSQL restarts by the migrate step at
  the latest.

Dependabot never proposes a new major version (PostgreSQL 19, Node.js 26, Caddy 3). That is an upgrade of its own.
A PostgreSQL major version needs the data migrated, and this guide has no procedure for that yet.

## Upgrading the operating system or Docker

Not covered by these scripts. Make a manual backup first (`backup run --kind manual`) and follow the vendor's
instructions. The pharmacy's data stays in the Docker volumes.
