# Restore drill

The drill proves that a pharmacy can be brought back from its backup within the agreed recovery time (#151 Part 3,
revised review §9.5, NFR-5). It loads a realistic volume into a fresh stack, backs it up, destroys the stack, and
recovers it by following [restore.md](restore.md) step by step, timing each step.

Run it on a drill machine only: it destroys the `pms` stack on the machine it runs on, data included.

## Running it

Build the images first ([deployment.md](deployment.md)), with `deploy/.env` in place. Then, from the repository
root, with Node 24:

```bash
DRILL_CONFIRM=destroy e2e/restore-drill.sh
```

It takes about an hour, most of it loading the data. It writes a results table at the end.

- **The data** is loaded through the API by `e2e/drill/generate.ts`, as the pharmacy's staff would enter it, so the
  audit chain, the stock ledger and the attachments are real. The agreed volume (revised review §9.5, approved with
  §13.3) is the default: 150,000 sales (about 600,000 lines) on shifts of 150 sales, 1,500 products, 3,000 patients,
  and 5,000 prescriptions, each with a scan of about 150 KB. The `DRILL_*` settings change it.
  The administrator sets up two-step sign-in, then turns `security.two_step_required` off for the drill's
  installation, so that the owner, who signs in again at every later step, needs no authenticator
  ([two-step-sign-in.md](two-step-sign-in.md)).
- **The backup** is the one the nightly run makes. It is copied out, as to a USB drive, with the configuration
  archive and the owner's private key.
- **A sale after the backup** is made on the old server: work that a restore cannot bring back.
- **The loss:** the stack, all its volumes and `deploy/.env` are destroyed.
- **The recovery** follows restore.md, steps 1 to 6, then makes the first sale. The time from the start of step 1 to
  that sale is the measured recovery time (RTO).

## Pass criteria

All of these are checked by the script; any failure stops it.

- The restore's own checks pass: audit chain intact, stock ledger sound, every attachment matching its fingerprint.
- `audit-verify` and `ledger-check` pass, run as the API's own database user.
- The row counts, today's day report and a prescription scan are identical to the old server at the time of the
  backup. `deploy/.env` is identical.
- The sale made after the backup is not there (the data lost is exactly what came after the backup).
- A counter PC that trusts the old server's certificate authority connects without a warning.
- A new sale succeeds.
- The measured RTO is within the target, with margin.

## Results

Drill of 23 December 2026, on the code of PR #153 (`a39337d`), with the production images. **Passed.**

- **Machine:** a cloud machine with 4 CPUs, 15 GB of memory and an SSD, running Ubuntu 24.04 and Docker 29. That is
  close to the baseline pharmacy server (4 cores, 8 GB, SSD; revised review §9.6), but it is not that hardware.
- **Volume:** 150,000 sales with 600,173 lines on 1,001 shifts; 601,673 stock movements; 3,000 patients; 5,000
  prescriptions with 5,000 scans; 168,115 audit events. Database: 1,456 MB.

| Measure | Result |
|---|---|
| Backup (B1): dump, encryption and full read-back | 73 s |
| Backup file, encrypted | 974 MB (the scans, already compressed, are most of it) |
| Restore step 1: unlock the configuration | 1 s |
| Restore step 2: configuration in place | 0 s |
| Restore step 3: empty database | 7 s |
| Restore step 4: decrypt check, restore and its checks | 33 s |
| Restore step 5: migrations and start | 8 s |
| Restore step 6: checks (audit chain, ledger, counter PC trust, report) | 6 s |
| First sale | 1 s |
| **Measured RTO**, from step 1 to the first sale | **56 s**, against a target of 1 hour (NFR-5) |
| RPO | Everything after the backup was lost, and only that: the sale made after it was gone |

Every pass criterion was met. The measured time excludes what the restore does not control (see below). With the
nightly backup, the data at risk is up to one day's work, which the pilot's parallel paper record covers.

## Findings

1. **Runbook step 3 started too much (fixed in this change).** It ran `up`, which also starts the backup service.
   On the new, empty database the service would make a backup at once, and on a surviving backup disk that empty
   file would become the newest backup. Step 3 now starts only the database, with its migrations.
2. **Document numbers are issued again after a restore (for the owner to decide).** The first sale after the
   restore took the number of the sale made after the backup, which was lost: `B01-SAL-2026-150001` both times. Any
   receipt printed between the last backup and the failure carries a number the restored system will issue again, to
   a different sale. The same applies to every numbered document. Whether this is acceptable under the receipt and
   invoice rules is **EVR** (tax adviser, #23). One possible remedy is a gap in every numbering sequence after a
   restore, set by the person restoring from the last paper receipt. Nothing has been changed: this needs the
   owner's decision.
3. **`down -v` keeps Caddy's restored volume.** The volume made in restore.md step 2 is not created by Compose, so
   `docker compose down -v` leaves it. This is harmless, and the certificate authority is kept.
4. **History spread.** The generated data falls on one business day, not three years. The restore time depends on
   the size of the data, not its dates. Reports over three years were not exercised by this drill.

## Not covered by this drill

- **Point-in-time recovery** (revised review §9.5 step 5): WAL archiving and base backups are in place (#188
  part 1, [backup.md](backup.md)); the restore command and its drill are #188 part 2.
- **The site's own hardware.** The drill ran on a cloud machine. Repeat it on the pharmacy's server, or one like it,
  before go-live, and when the data has grown.
- **Time the restore does not control:** fetching the USB drive and the key holder, preparing a replacement server,
  and downloading or building the images. These count towards the pilot's target of one business day.
