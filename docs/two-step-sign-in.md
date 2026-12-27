# Two-step sign-in

Two-step sign-in (CA-08, #170) asks for a 6-digit code from an authenticator app on the user's phone after the
password. The app works offline: it needs no internet, no SMS and no account with anyone. Any app that reads an
`otpauth://totp/` address works (for example Google Authenticator, Microsoft Authenticator, Aegis or FreeOTP).

Each user manages their own on **My account** (the link at the top of every page). Administrators reset another
user's on that user's page.

The rule is the setting `security.two_step_required`, on by default. Someone with `settings.manage` can turn it off on
the Settings page; the change is recorded in the audit trail like every setting. Turning it off is for a pharmacy that
has decided so, not for convenience: it removes the protection for every administrator at once.

## Who must use it

Anyone whose roles grant at least one of these permissions:

| Permission | Why |
|---|---|
| `users.manage`, `roles.manage` | Who may do what |
| `settings.manage` | Limits, approvals, the pharmacy's rules |
| `backups.manage` | The pharmacy's data |
| `prices.change` | Prices |
| `rx.controlled` | Controlled medicines |

With the default roles that is the **Owner**, **Administrator** and **Pharmacist**. Anyone else may turn it on for
their own account. The rule follows the permissions, not the role names: a custom role that grants one of these
permissions makes its users need it too.

Whether Ethiopian law or EFDA requires two-step sign-in for a pharmacy system: **EVR** (to be verified with EFDA).
The rule above is the owner's decision (2026-12-26), not a legal requirement.

## At sign-in

1. The user signs in with their username and password.
2. If they already use two-step sign-in, they type the code their app shows. A code is accepted once: the same code
   cannot open a second session.
3. If they must use it and have not set it up yet, they set it up now: the screen shows a QR code (and the key as
   text, for an app that cannot scan), they add it to the app, and type the first code. They then get **ten recovery
   codes**, shown only once, with a button to print them. The app opens when they say they have kept them.

A one-time password from an administrator is changed after the second step.

Until the second step is done the session can do nothing else, and it ends after 10 minutes. A wrong code counts like
a wrong password: after the same number of tries the account is locked for the same time.

## Switching user with a PIN

A PIN switch at a shared counter opens **counter work only**. The user's administration permissions (`users.manage`,
`roles.manage`, `settings.manage`, `backups.manage`) are left out of that session: to manage users, roles, settings or
backups they sign in with the password and the code. Unlocking one's own idle terminal with the PIN keeps the way that
session was signed in.

## Recovery codes

Each recovery code is used instead of the app's code, once, for example after a phone is lost (**Use a recovery code
instead** at sign-in). They look like
`ABCD-EFGH-IJKL-MN23`; spaces, dashes and small letters do not matter when typing one. Keep them on paper, apart from
the phone. On **My account** a user can get ten new ones (with their password); the old ones stop working. There too: **Use a
new phone** (the old phone keeps working until the new one is confirmed; then the user's other sessions end) and, for a
user whose roles do not need it, **Turn off two-step sign-in** (password and a code).

## If a user loses their phone and their recovery codes

- **Another user:** someone with `users.manage` opens the user's page and chooses **Reset two-step sign-in**
  (`POST /api/v1/users/{id}/two-step/reset`). Their sessions end and they set it up again at the next sign-in. It is recorded in the
  audit trail (`user.two_step_reset`). Nobody can reset their own this way.
- **The last administrator:** use break-glass at the server, below.

## Break-glass at the server console

When no administrator can sign in (lost phone and codes, forgotten password, locked out), someone at the server can
give an administrator a one-time password:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/break-glass.mjs admin
```

It works only for an active user who can manage users. It:

- prints a one-time password, which must be changed at the next sign-in;
- clears the account's lockout;
- removes the account's two-step sign-in, which they set up again at the next sign-in;
- ends the account's sessions;
- records `user.break_glass` in the audit trail, with the username, as the system.

### Sealed-envelope procedure

Break-glass needs only access to the server, so who can reach the server is who can use it. The pharmacy keeps a
record of each use:

1. The owner writes the server's sign-in (the operating system account that may run `docker compose`) on paper, seals
   it in an envelope, signs across the seal and dates it. The envelope is kept apart from the server, with the
   backup key's passphrase rules ([key-custody-record.md](key-custody-record.md)).
2. Whoever opens the envelope writes on it, or on a sheet kept with it, the date, their name and why.
3. They run break-glass, sign in with the one-time password, choose a new password and set up two-step sign-in again.
4. The owner reviews the `user.break_glass` event on the Audit page, changes the server's sign-in, and seals a new
   envelope.

Whether this procedure meets any EFDA requirement for access control records: **EVR**.

## The key: `MFA_KEY`

The secrets the apps share with the server are kept encrypted in the database with `MFA_KEY` from `deploy/.env`
(AES-256-GCM). The database never holds them in the clear, and recovery codes are kept only as hashes, so a copy of
the database alone gives nobody a working code.

- **Make it once** when installing: `openssl rand -hex 32` (64 characters). The API refuses to start without it.
- **Never change it** on a running installation: every user's app would stop matching, and each would need a reset.
- **Backups carry it.** Every encrypted backup holds `deploy/.env`, so a restore ([restore.md](restore.md)) brings the
  same key back and the apps keep working.
- **Custody.** Keep a copy of `deploy/.env` with the same care as the backup key: anyone with it and a copy of the
  database could make codes. Record where the copy is in the [key custody record](key-custody-record.md) (#151).

### Upgrading to the version with two-step sign-in

That version needs `MFA_KEY` in `deploy/.env` before the upgrade:

```bash
echo "MFA_KEY=$(openssl rand -hex 32)" >> deploy/.env
```

Without it `deploy/upgrade.sh` stops at the build step, before anything has changed, with
`set MFA_KEY in deploy/.env`.
