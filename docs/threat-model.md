# Threat model

Phase 3 QA, CA-20 (#179), finding S-12. This is a lightweight STRIDE review of the PMS as it is installed: one
server on the pharmacy's local network, counter PCs using a browser, nightly encrypted backups (ADR-0005).

**Status: draft, for the owner's approval.** Each "Proposed" line is a suggestion. Nothing in it is built until the
owner approves it as its own issue.

## What is protected

| Asset | Why it matters |
|---|---|
| Patient records, prescriptions and their photos, dispensing history | Health data about named people (R10, Personal Data Protection Proclamation, 2024) |
| Controlled-medicine registers and stock | Inspected by the authority; diversion is a crime |
| Sales, cash, payables and tax records | Money, and records the tax authority relies on |
| Prices and stock levels | Fraud and loss |
| The audit trail | The proof of who did what (ADR-0011) |
| Backups, the backup key, `deploy/.env` (database passwords, `MFA_KEY`) | Whoever holds them holds all of the above |

## Where trust changes

1. **Counter PC → server.** Browsers on the pharmacy network reach Caddy on ports 80 and 443 (HTTPS with the
   pharmacy's own certificate authority, `tls internal`). Only Caddy is published; PostgreSQL and the API are
   reachable only inside Docker (`deploy/compose.yml`).
2. **User → API.** Every request is checked for a session and a permission on the server (ADR-0009, ADR-0010).
3. **Server console → everything.** Whoever can sign in to the server, or take its disk, can read `deploy/.env` and
   the database files, and can run break-glass ([two-step-sign-in.md](two-step-sign-in.md#break-glass-at-the-server-console)).
4. **Backup copies → outside the server.** USB disks and off-site copies are encrypted to the owner's public key; the
   private key is kept off the server ([backup.md](backup.md), [key-custody-record.md](key-custody-record.md)).
5. **Import files → the app.** Spreadsheets and CSV files from suppliers or old systems are read in the browser,
   then sent to the API as rows.

## The four scenarios

### 1. An insider at the counter

A cashier, pharmacist or manager misuses their own access: takes cash, sells without recording, gives unapproved
discounts, diverts controlled medicines, or looks up a patient out of curiosity.

| STRIDE | Threat | Controls built | Left open |
|---|---|---|---|
| Spoofing | Uses a colleague's session or password | Own account per person; idle lock after `security.idle_lock_minutes` (default 5) and PIN switch, which always opens a new session (ADR-0009); lockout after 5 wrong tries | A PIN seen over a shoulder works on that branch's counters. Accepted risk: a PIN cannot open a session on its own, only switch a locked one. |
| Tampering | Changes a sale, price or stock after the fact | Posted documents are corrected only by new documents (voids, returns, adjustments, batch corrections), each audited; price changes need `prices.change` and two-step sign-in; adjustments over a role's limit need approval | — |
| Repudiation | Denies having done it | Every change writes an audit event in the same transaction, in one hash chain (ADR-0011); `audit:verify` finds a changed or removed event | See scenario 2: the server's owner could rewrite the whole chain. |
| Information disclosure | Browses patients without a reason | Patients need `patients.view`; a cashier does not have it. Every opened patient record is audited (`patient.viewed`, #117), and the audit page filters by patient | Nobody reviewed the reads routinely. A monthly look is now one of the incident procedure's routine checks. |
| Denial of service | Leaves a till unusable, hides held sales | Shifts, held-sale lists and the day close show what is open | — |
| Elevation of privilege | Gives themselves more rights | Roles and users need `roles.manage` / `users.manage`, both with two-step sign-in; the authorization matrix is tested | — |
| Fraud (cash and stock) | Short till, unrecorded sale, diverted controlled stock | Shift close counts cash by denomination and records the variance; day close; exceptions report by user (#138); controlled register and count sign-off (#114) | Detection depends on someone reading these reports. |

### 2. A stolen server, disk or backup

Someone takes the server PC, its disk, a backup USB disk, or the off-site copy.

| STRIDE | Threat | Controls built | Left open |
|---|---|---|---|
| Information disclosure | Reads the database from a stolen **backup** | Backups are encrypted with GPG to the owner's public key; the private key is never on the server, and the backup service refuses to run if it finds one ([backup.md](backup.md)) | Safe only while the key custody rules are kept ([key-custody-record.md](key-custody-record.md)). |
| Information disclosure | Reads the database from a stolen **server or disk** | Passwords are Argon2id hashes; session tokens are stored as SHA-256 hashes (ADR-0009); two-step secrets are encrypted with `MFA_KEY` | **The database files and `deploy/.env` are not encrypted on the server's disk.** A thief with the disk can read every patient record, and `MFA_KEY` is in `deploy/.env` beside it. **Proposed:** full-disk encryption (LUKS) for the server's data disk in the installation guide, with how the server unlocks after a power cut. This has to be weighed against unattended restarts after power loss ([power.md](power.md)). |
| Spoofing | Uses Caddy's root key from a stolen **server or disk** to pose as the server to the counter PCs | The certificate authority can be replaced, and the new root put on each PC ([deployment.md](deployment.md#replacing-the-certificate-authority), #181); the incident procedure says when | Until it is replaced, a device on the pharmacy network holding the key is trusted by every PC. The key is not encrypted on the disk (follow-up 1 below). |
| Tampering | Changes records and puts the disk back | Audit chain and `audit:verify`; the restore check verifies the chain, the ledger and attachments ([restore.md](restore.md)) | ADR-0011: someone with the owner's database access could rebuild the chain from the first changed event. **Proposed:** print the chain's head hash on the day-close report, so a later rewrite no longer matches paper. |
| Denial of service | The pharmacy has no server | Nightly backups, weekly test restore, restore onto a new server ([restore.md](restore.md)); paper fallback and late entry ([paper-fallback.md](paper-fallback.md)) | — |

### 3. A compromised counter PC

A counter PC has malware (a keylogger, a malicious browser extension), or someone uses it while it is left signed in.

| STRIDE | Threat | Controls built | Left open |
|---|---|---|---|
| Spoofing | Captures a password and signs in elsewhere | Two-step sign-in for every account with users, roles, settings, backups, prices or controlled-medicine permissions (`TWO_STEP_PERMISSIONS`, #170); lockout and per-address rate limit | A cashier's password alone is enough to sign in as that cashier. Accepted: cashiers hold no two-step permission. |
| Information disclosure | Steals the session | The session cookie is `HttpOnly`, `Secure`, `SameSite=Strict`; requests that change anything need the CSRF token; a Content Security Policy that allows only the app's own scripts, styles, fonts, images and connections, with no inline code and no framing (#181); violations are logged | Malware running in the browser can act as the signed-in user while the session lasts. |
| Information disclosure | Reads pages left open | Idle lock after 5 minutes; every API answer, attachments included, is `Cache-Control: no-store`, so the browser keeps none on disk (#181) | Pages still open on screen show their data until the idle lock. |
| Spoofing (network) | A rogue device on the pharmacy network poses as the server | HTTPS with the pharmacy's own CA, installed on each counter PC ([deployment.md](deployment.md)); a procedure to replace the CA if its key is exposed ([deployment.md](deployment.md#replacing-the-certificate-authority)) | Staff who click past a certificate warning defeat it. The installation guide tells them not to. |
| Denial of service | Floods the server | Per-address sign-in limit; request size limits (1 MB, imports 16 MB) | The server's ports are open to the whole network segment (`PMS_BIND_ADDRESS` defaults to `0.0.0.0`). **Proposed:** a firewall step in the installation guide that allows only 80 and 443 (and SSH from the owner's PC). |

### 4. A malicious import file

An import file, for products, suppliers, opening stock or a price list, is crafted or tampered with.

| STRIDE | Threat | Controls built | Left open |
|---|---|---|---|
| Tampering | Wrong prices, quantities or codes slip in | The import screen shows a dry run first, with each row and its errors; rows are validated against the shared contracts on the server; only users with the import's permission can commit; the commit is audited | A careful-looking file with wrong numbers passes; the dry run is the person's check. |
| Elevation / code | A file runs code | Spreadsheets are read in the browser by the app's own reader (`apps/web/src/lib/xlsx.ts`, cell text only, no macros or formulas run); the API receives JSON rows | — |
| Information disclosure (export) | A name like `=HYPERLINK(...)` runs as a formula when an export is opened in Excel | CSV exports quote cells that start with `=`, `+`, `-` or `@` (`apps/web/src/lib/csv.ts`) | **To check in CA-14:** the same guard for Excel exports. |
| Denial of service | A huge or "zip bomb" workbook | The API reads at most 16 MB of rows | The browser unzips a workbook with no size limit, so a crafted file can freeze that user's tab (not the server). **Proposed:** refuse workbooks over a set size before unzipping. |
| Attachments | A disguised file uploaded as a prescription photo | JPEG, PNG, WebP and PDF only; the first bytes must match the type; at most 5 MB, 10 per record; served with the record's permission (ADR-0017) | — |

## Proposed follow-ups, for the owner

None of these is built yet. Each would be its own small issue once approved.

1. Full-disk encryption for the server's data disk, with a tested unlock after power loss.
2. A firewall step in the installation guide (80, 443, and SSH from the owner's PC only).
3. The audit chain's head hash on the printed day-close report.
4. A size limit for import workbooks before they are unzipped in the browser.
5. The formula guard for Excel exports. (`Cache-Control: no-store` on API answers, proposed here with it, was built in #181.)
6. A routine look at the patient-read audit. It is now one of the incident procedure's routine checks
   ([incident-response.md](incident-response.md)); what is left is a report that makes it quick.
7. A guide (or command) for changing the database passwords, and an export of the Audit page, both needed by the
   incident procedure.

## Review

| | Name | Date | Signature |
|---|---|---|---|
| Approved by the owner | | | |
| Next review (yearly, or after a major change or an incident) | | | |
