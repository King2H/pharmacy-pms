# Installing a pharmacy server

How a pharmacy's server is set up (ADR-0005): a dedicated PC with **Ubuntu Server LTS and Docker Engine** runs
PostgreSQL 18, the application and Caddy (HTTPS) with `deploy/compose.yml`. Counter PCs only need Chrome or
Edge. These are the same images CI tests with the E2E journeys.

Nightly encrypted backups are set up with [backup.md](backup.md), and a lost server is replaced with
[restore.md](restore.md) (#151). Whoever looks after backups sees their state on the System status page, with a
banner when one is overdue ([backup.md](backup.md#status-page-and-banner)). New versions are installed with
[upgrade.md](upgrade.md): a verified backup first, and a rollback if needed (#155). The
[restore drill](restore-drill.md) passed on a cloud machine and is to be repeated on the site's hardware. What to do if data
may have been exposed or changed is in [incident-response.md](incident-response.md), beside the
[threat model](threat-model.md) it answers. Print the procedure and keep it by the server. Until the release gates have passed, this guide is for trials, not for a pharmacy's real data.

## 1. Prepare the server (once)

Ubuntu Server LTS, 4 cores, 8 GB RAM, SSD, on a UPS, with a fixed address on the pharmacy's network
(e.g. `192.168.1.10`). Install Docker Engine with the Compose plugin
(https://docs.docker.com/engine/install/ubuntu/) and Git. Set up the UPS to shut the server down on low battery,
and prepare a standby PC, as in [power.md](power.md).

```bash
git clone https://github.com/King2H/pharmacy-pms.git
cd pharmacy-pms
cp deploy/.env.example deploy/.env
nano deploy/.env
```

In `deploy/.env`:

- `POSTGRES_PASSWORD` and `API_DB_PASSWORD`: two different passwords of letters and digits only
  (`openssl rand -hex 24` makes one). Keep a copy somewhere safe; the file stays on the server. The stack refuses to
  start with the example passwords of `deploy/.env.example`.
- `MFA_KEY`: the key that encrypts two-step sign-in secrets, 64 characters (`openssl rand -hex 32` makes one). Never
  change it once users have set up two-step sign-in; keep a copy like the backup key ([two-step-sign-in.md](two-step-sign-in.md#the-key-mfa_key)).
- `PMS_HOST`: the address the counter PCs will type, e.g. `192.168.1.10` (or a name your router resolves).

## 2. Start

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build --wait
```

The first start builds the image (a few minutes), creates the database, applies the migrations and starts the
API and Caddy. Every later start applies new migrations before the API starts. The services restart by themselves
after a power cut.

## 3. Set up the pharmacy (once)

Write the organization and first branch into a file shaped like `docs/setup.example.json`, then:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env exec -T api sh -c 'cat > /tmp/setup.json && node api/dist/setup.mjs /tmp/setup.json' < my-setup.json
docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/create-admin.mjs admin "Full Name"
```

The second command prints the administrator's one-time password once; it must be changed at the first sign-in.
If no administrator can sign in later, see break-glass in [two-step-sign-in.md](two-step-sign-in.md#break-glass-at-the-server-console).

## 4. Trust the server's certificate on each counter PC (once per PC)

Caddy is its own certificate authority (`tls internal`): no internet needed. Copy its root certificate off the
server:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env cp caddy:/data/caddy/pki/authorities/local/root.crt ./pms-root.crt
```

On each Windows counter PC: double-click `pms-root.crt` → **Install Certificate** → **Local Machine** → **Place all
certificates in the following store** → **Trusted Root Certification Authorities**. Restart the browser and open
`https://<PMS_HOST>`. The certificate is valid for ten years and stays the same while the `caddy-data` volume is
kept.

### Replacing the certificate authority

Caddy's root key, `root.key` in the `caddy-data` volume, lets whoever holds it pose as the server to every
counter PC. Replace the certificate authority (#181):

- when that key may have left the pharmacy's control: a stolen or lost server or disk, or a configuration
  archive and the backup private key exposed together ([incident-response.md](incident-response.md));
- before the root expires, ten years after the server was installed (`notAfter` below).

The counters show a certificate warning from step 3 until each PC has the new root, so do it at a quiet time.

1. **Note the root in use**, to remove it from the PCs later:

   ```bash
   docker compose -f deploy/compose.yml --env-file deploy/.env cp caddy:/data/caddy/pki/authorities/local/root.crt ./pms-root-old.crt
   ```

   ```bash
   openssl x509 -in pms-root-old.crt -noout -subject -enddate -fingerprint -sha1
   ```

2. **Stop Caddy and delete its certificate authority** and the certificates it issued:

   ```bash
   docker compose -f deploy/compose.yml --env-file deploy/.env stop caddy
   ```

   ```bash
   docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps --entrypoint rm caddy -rf /data/caddy/pki/authorities/local /data/caddy/certificates/local
   ```

3. **Start Caddy.** It makes a new root at once:

   ```bash
   docker compose -f deploy/compose.yml --env-file deploy/.env up -d --wait caddy
   ```

4. **Copy the new root off** as in step 4 above (`pms-root.crt`), and note its SHA-1 fingerprint:

   ```bash
   openssl x509 -in pms-root.crt -noout -subject -enddate -fingerprint -sha1
   ```

   The new root has the same name as the old one when both were made in the same year ("Caddy Local Authority -
   2026 ECC Root"). Only the fingerprint tells them apart.

5. **On each counter PC:** install `pms-root.crt` as in step 4 above. Then remove the old root:
   - Open **Manage computer certificates** → **Trusted Root Certification Authorities** → **Certificates**.
   - Open each "Caddy Local Authority" certificate. On **Details**, the **Thumbprint** that matches the old SHA-1
     fingerprint (without the colons) is the one to delete.
   - Restart the browser.

6. **Make a backup now** ([backup.md](backup.md)), so the configuration archive holds the new root:

   ```bash
   docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps backup run --kind manual
   ```

Older backups still hold the old root. Restoring the configuration from one of them ([restore.md](restore.md))
brings the old root back. The counters then warn until the replacement is done again from step 1. After a key
exposure, never put the old root back on the PCs.

Tried on the production images (#181): after step 3 the server answered with the new root, and a client that
trusted only the old root was refused. The backup from step 6 held the new root.

## Everyday commands

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env ps                 # is everything running?
docker compose -f deploy/compose.yml --env-file deploy/.env logs -f api        # the API's log
docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/audit-verify.mjs
docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/ledger-check.mjs
git fetch --tags && deploy/upgrade.sh v1.1.0                                  # update (upgrade.md)
```

Never run `down -v` on a pharmacy's server: `-v` deletes the database.
