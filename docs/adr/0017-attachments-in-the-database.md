# ADR-0017: Attachments are kept in the database

- **Status:** Proposed
- **Date:** 2026-12-14
- **Decision owner:** King2H
- **Related:** #111, ADR-0005 (LAN-first on-premises deployment); Phase 1 §3.2 R3, R5, R9 and §8.6

## Context

Prescriptions (#111) keep a photo or scan of the paper prescription (R3), and later documents will too: disposals
(R5, the authority's form), expenses and supplier invoices. Phase 1 §8.6 sketched an `attachment` table pointing to
files on a disk volume. The pharmacy runs on one on-premises server (ADR-0005), backups are still to come (FR-AUD-3),
and a photo of a prescription is health data (R10): who may read it follows the record it belongs to.

## Decision

1. **Files are rows.** `attachment` keeps the file itself (`bytea`, stored uncompressed out of line), its name,
   media type, size and SHA-256, and which record it belongs to (`owner_type`, `owner_id`). It is written in the
   same transaction as the audit event that records it.
2. **Never changed or deleted** (R9): the API's database user has no UPDATE or DELETE on it. A wrong photo is
   followed by the right one.
3. **Small and checked.** Photos and scans only (JPEG, PNG, WebP, PDF), at most 5 MB and 10 per record. The file's
   first bytes must match its media type, and the same file sent twice is kept once.
4. **Read through the owner.** An attachment is served at its record's address
   (`/prescriptions/:id/attachments/:attachmentId`) with that record's permission, and is never cached by the browser.

## Consequences

- One backup (the database dump) holds every record and the proof attached to it; a restore cannot leave a
  prescription without its photo or a file without its prescription.
- No file paths, volume, permissions or clean-up job to keep in step with the database.
- The database grows with the photos: at about 300 KB a photo and 100 prescriptions a day, about 10 GB a year. This
  is within what one PostgreSQL server and its dumps handle; if it is ever not, `content` can move to files behind
  the same table and addresses without changing the API.

## Alternatives considered

- **Files on a disk volume** (Phase 1 §8.6): smaller database, but two things to back up and restore together, and
  files outside the database's transactions and permissions.
- **An object store** (S3-compatible): suits the cloud, not a LAN-first pharmacy with an optional internet link.
