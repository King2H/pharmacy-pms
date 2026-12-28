# Incident response

Phase 3 QA, CA-20 (#179), finding S-20. What to do when something may have gone wrong with the PMS's data: a stolen
server or backup disk, a password or key that others may know, records that look changed, malware on a counter PC,
or staff misuse. Keep a printed copy beside the server.

**Status: draft, for the owner's approval.** Anything marked **EVR** is a legal duty still to be validated by
counsel (CA-05). This page does not say what the law requires.

## Who decides

| Role | Name | Phone |
|---|---|---|
| Decides (the owner / pharmacy manager) | | |
| Deputy, when the owner cannot be reached | | |
| Pharmacist in charge | | |
| Counsel | | |
| Whoever looks after the server | | |

The person who decides opens the incident, decides what to shut down, and decides who is told. Anyone who notices
something tells them at once. Nobody waits to be sure.

## 1. Note it (the first minutes)

Write down, on paper or in the incident record below:

- the date and time, who noticed, and what they saw;
- which computers, users and records are involved.

Do not try to fix or tidy anything before it is written down.

## 2. Contain it

Pick what fits. Each step is reversible.

| What happened | First step |
|---|---|
| A user's password or PIN may be known to others | Deactivate the user (Users page): their sessions end at once. Then reset their password and, if they use it, their two-step sign-in. |
| A counter PC may have malware | Unplug it from the network. Sell on another counter or on paper ([paper-fallback.md](paper-fallback.md)). Change the passwords of everyone who used it. |
| The server, its disk or a backup disk is lost or stolen | Treat everything on it as read. Change `POSTGRES_PASSWORD` and `API_DB_PASSWORD` on the new or recovered server, and every user's password. Caddy's root key went with it: replace it (step 5). If the private backup key or `MFA_KEY` may have gone with it too, see step 5. |
| Records look changed | Do not change anything. Take a backup now (step 3), then check the audit chain. |
| Staff misuse (cash, stock, patient records) | Keep the person's account but remove the roles that allow it. The audit trail stays as it is. |

## 3. Keep the evidence

Run these on the server, in the `pharmacy-pms` folder, before any repair:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps backup run
```

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/audit-verify.mjs
```

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/ledger-check.mjs
```

- The backup keeps the database as it is now, encrypted ([backup.md](backup.md)). Keep that file and do not let it
  be rotated away: copy it to a separate disk.
- The audit chain check finds a changed, removed or reordered event, and where it is (ADR-0011). Write down its
  output.
- The Audit page shows who did what and when. It filters by action, user, dates and patient (patient reads are
  recorded). Print the pages that concern the incident, or write down the events: it has no export yet.
- Keep the API's log for the period:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env logs --since 72h api > incident-api.log
```

## 4. Recover

- **Records damaged or the server gone:** restore onto a clean server ([restore.md](restore.md)), from a backup taken
  before the incident. The restore checks the audit chain, the stock ledger and the attachments.
- **Sales made on paper meanwhile:** enter them with late entry ([paper-fallback.md](paper-fallback.md)).
- **A wrong record:** correct it with a new document (return, adjustment, batch correction). Nothing is deleted, so
  the record of the incident stays.

## 5. Keys and passwords

| If this may be known to others | Do this |
|---|---|
| The private backup key or its passphrase | Make a new key pair ([backup.md](backup.md)); give the server the new public key; update the [key custody record](key-custody-record.md). Old backups stay readable with the old key, so whoever holds it can still read them. |
| `MFA_KEY` | Treat every user's two-step secret as known: reset two-step sign-in for every user, so each sets it up again ([two-step-sign-in.md](two-step-sign-in.md)). Do not change `MFA_KEY` itself without following that page. |
| Caddy's root key (`caddy-data`, on the server and in each configuration archive) | Replace the certificate authority and the root on every counter PC ([deployment.md](deployment.md#replacing-the-certificate-authority)). Otherwise a device holding the key can pose as the server. |
| `POSTGRES_PASSWORD` or `API_DB_PASSWORD` | Change them in the database and in `deploy/.env`, then restart the stack. There is no step-by-step guide for this yet: whoever looks after the server does it, and the owner records it here. |

## 6. Who is told

Decided by the owner, with counsel.

- **Patients whose data may have been read or lost:** whether, how and by when they must be told is **EVR**
  (Personal Data Protection Proclamation, 2024).
- **The data protection authority:** whether a report is required, to whom, and by when is **EVR**.
- **The medicines regulator:** if controlled-medicine stock or registers are involved, whether a report is required
  is **EVR**.
- **The tax authority:** if sales or tax records are lost or changed, whether a report is required is **EVR**.
- **The police:** for theft or fraud, as the owner decides.

Until counsel answers, write down who was told, when, and what was said.

## 7. Afterwards

Within a week, the owner and those involved write down what happened, why, and what changes. Review the
[threat model](threat-model.md) if the incident showed something it missed.

## Routine checks

These find incidents early:

- Daily: the backup status banner and the day-close report.
- Weekly: the test-restore result ([backup.md](backup.md)).
- Monthly: the exceptions report by user, and the patient-read audit for reads with no visit.

## Incident record

| | |
|---|---|
| Date and time noticed | |
| Noticed by | |
| What was seen | |
| Systems, users, records involved | |
| Containment steps (who, when) | |
| Evidence kept (backup file name, audit check result, exports) | |
| Recovery steps | |
| Who was told, when | |
| Closed by, date | |
