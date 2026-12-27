# Backup key custody record

Every backup is encrypted to one GPG key pair ([backup.md](backup.md)). The server holds only the public key. The
private key and its passphrase are the only way to read a backup: if they are lost, every backup is unreadable, and
if they leak, anyone holding a backup file can read every patient and sale in it.

This record says who holds each part. Print it, fill it in by hand when the key pair is made, and have the owner sign
it. Keep the signed copy with the pharmacy's legal documents, **not** with the key or the passphrase.

Fill in a new record whenever a keeper changes, a copy moves, or the key is replaced. Keep the old ones.

## The key

| | |
|---|---|
| Pharmacy | |
| Key name (as in `gpg --list-keys`) | |
| Fingerprint (`gpg --fingerprint`, 40 characters) | |
| Made on (date) and by | |
| Made on which computer (never the server) | |

## Where the parts are

| Part | Where it is kept | Keeper | Since (date) |
|---|---|---|---|
| Private key, copy 1 (USB drive) | | | |
| Private key, copy 2 (USB drive, another place) | | | |
| Passphrase (on paper, apart from both drives) | | | |
| Public key on the server (`deploy/backup-key/public-key.asc`) | Pharmacy server | | |
| Copy of `deploy/.env` (holds `MFA_KEY`, [two-step-sign-in.md](two-step-sign-in.md#the-key-mfa_key)) | | | |
| Break-glass envelope ([two-step-sign-in.md](two-step-sign-in.md#sealed-envelope-procedure)) | | | |

## Rules the keepers agree to

1. The private key is never copied to the server, except during a restore, and is removed straight after
   ([restore.md](restore.md) step 7).
2. The passphrase is never kept with a copy of the private key, never sent by message or email, and never typed into
   any computer except during a restore or a drill.
3. If a copy is lost or may have been seen by someone else, the owner is told the same day. A new key pair is then made,
   the new public key is put on the server, and new backups are made. Old backups stay readable only with the old key,
   so keep the old key safe until those backups have rotated away.
4. At least once a year, at the restore drill, both copies of the private key are checked: they still import, and
   they decrypt the newest backup.

## Checks

| Date | What was checked (drill, copy test, keeper change) | Result | By |
|---|---|---|---|
| | | | |

## Signature

I confirm the information above and accept these rules.

Owner: ____________________________   Signature: ____________________   Date: ____________

Keepers: __________________________   Signature: ____________________   Date: ____________
