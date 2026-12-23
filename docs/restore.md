# Restoring a pharmacy onto a new server

The runbook for when the server is lost, broken or stolen, or its database cannot be trusted (#151 Part 2, Phase 1
§7.9). It brings the pharmacy back from its newest backup onto a new (or reinstalled) server.

Every step here was run on the production images: CI runs it on every pull request (`e2e/backup-check.sh`), on a
second, empty stack. The [restore drill](restore-drill.md) followed it on the agreed synthetic volume (150,000
sales, 5,000 prescription scans): the pharmacy was selling again 56 seconds after step 1 began, on a cloud machine.

## What you need

- **A server** prepared as in [deployment.md](deployment.md) §1: Ubuntu Server LTS, Docker Engine and Git. Use the
  same pharmacy-pms release as the lost server, or a newer one, never an older one.
- **The newest backup** (`pms-<time>-<kind>.dump.gpg`) and **`pms-config-latest.tar.gpg`**. Take them from the second
  disk if it survived; otherwise from the newest USB drive or the off-site copy.
- **The owner's private key** (`private-key.asc`, on the custody USB drives) **and its passphrase**. Only the owner,
  or someone the [key custody record](key-custody-record.md) names, brings them. They stay on the server only for
  the restore.

Write down when you start. The drill (Part 3) compares how long each step took with the agreed recovery time.

## 1. Get the code and unlock the configuration

On the new server, as the administrator:

```bash
git clone https://github.com/King2H/pharmacy-pms.git
cd pharmacy-pms
```

Then check out the same release tag as the lost server, or a newer one.

Copy the two backup files and the private key from the USB drive into a folder only you can read, for example
`~/restore`. Then:

```bash
export GNUPGHOME=$(mktemp -d)
```

```bash
gpg --import ~/restore/private-key.asc
```

```bash
mkdir -m 700 ~/restore/config
```

```bash
gpg --decrypt ~/restore/pms-config-latest.tar.gpg | tar -x -C ~/restore/config
```

gpg asks for the passphrase. The folder now holds `env` and `caddy-data`.

## 2. Put the configuration in place

1. **The settings file**, with its passwords:

   ```bash
   cp ~/restore/config/env deploy/.env
   ```

   If the server's network address changed, update `PMS_HOST` in `deploy/.env`.

2. **The public key**, so the new server goes on making backups:

   ```bash
   gpg --armor --export > deploy/backup-key/public-key.asc
   ```

3. **Caddy's data**, so the counter PCs keep trusting the server's certificate. Load it before the first start:

   ```bash
   docker volume create pms_caddy-data
   ```

   ```bash
   docker run --rm -v pms_caddy-data:/data -v ~/restore/config/caddy-data:/src:ro postgres:18 cp -a /src/. /data/
   ```

   On the first start, Compose warns that the volume "already exists but was not created by Docker Compose". That
   is expected.

4. If the backup folder is a second disk, mount it and set `BACKUP_DIR` as in [backup.md](backup.md) step 3.

## 3. First start: an empty database only

Build the images, then start only the database and set it up empty, at the current version:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env build
```

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env run --rm migrate
```

Do not start everything yet (`up`): the backup service would back up the empty database at once, and on a surviving
backup disk that empty file would become the newest backup. **Do not set up the pharmacy** either (no `setup`, no
`create-admin`): the restore brings all of that back.

## 4. Restore the database

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps -v ~/restore:/restore:ro backup restore /restore/pms-20261222T223000Z-scheduled.dump.gpg --private-key /restore/private-key.asc
```

Use your own backup's file name. The restore asks for the passphrase, which is not shown as you type. Then:

1. **It decrypts the whole file first.** A wrong passphrase or a damaged file stops here, and the database is not
   touched.
2. **It replaces the database with the backup in one step.** If anything fails, the database is left empty, never
   half-restored.
3. **It checks the restored copy:** the audit chain, the stock ledger, and every prescription and expense attachment
   against the fingerprint stored with it.

It ends with:

```
Restore complete: audit chain intact, stock ledger sound, attachments intact.
```

| What it says | What it means |
|---|---|
| `already holds a pharmacy` | This database was set up or restored before. To overwrite it, add `--replace` and type `REPLACE` when asked. Make a backup of it first, if it can still be read. |
| `failed its checks` | The copy is not sound. Do not open the pharmacy on it. Restore the backup before this one and record what happened. |
| `gpg --decrypt failed` | Wrong passphrase or key, or a damaged file. Nothing was changed. |

## 5. Bring it up to date and start

Apply any migrations newer than the backup, set up the API's own database user, and start everything:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env run --rm migrate
```

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env up -d
```

## 6. Check before the pharmacy opens

- [ ] `docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/audit-verify.mjs` says
      the audit chain is intact.
- [ ] `docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/ledger-check.mjs` says
      the stock ledger is sound.
- [ ] A counter PC opens `https://<PMS_HOST>` **without a certificate warning**, and staff can sign in with their
      own passwords.
- [ ] The last sales, receipts and day close before the backup are there. Anything after the backup's time was lost
      and must be entered again from paper: receipts, invoices, the controlled-medicine register.
- [ ] A prescription's scan opens.
- [ ] A backup works on the new server:
      `docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps backup run --restore-test`.

## 7. Remove the private key from the server

```bash
rm -rf ~/restore "$GNUPGHOME"
```

The private key goes back on its USB drive, to its keeper.

## Record what happened

Write down the date, why the restore was needed, which backup file was used, the time from start to the pharmacy
opening, and what had to be entered again. Keep this with the key custody record, and tell the owner.
