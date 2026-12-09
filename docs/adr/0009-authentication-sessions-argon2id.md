# ADR-0009: Authentication: server-side sessions, built-in Argon2id, PIN switch

- **Status:** Proposed
- **Date:** 2026-12-09
- **Decision owner:** King2H
- **Related:** Phase 1 §4.3, §7.6, NFR-6 (OWASP ASVS L2), issue #18

## Context

Counters are shared PCs on a LAN. Staff change several times a shift, and shared logins would destroy
accountability. Passwords must survive a stolen database copy. The API is one process per pharmacy (V1).

## Decision

1. **Server-side sessions.** `POST /auth/login` sets an HTTP-only, `SameSite=Strict`, `Secure` cookie holding a
   random 256-bit token. The database stores only its SHA-256, so a database copy cannot be used to sign in.
   Sessions end on logout, switch, password change or deactivation, or by timeout: idle
   (`SESSION_IDLE_TIMEOUT_MINUTES`, default 8 h) and absolute (`SESSION_ABSOLUTE_TIMEOUT_HOURS`, default 12 h).
   Rows are kept, with the reason they ended.
2. **CSRF.** Each session has a random token, sent back in the login answer and in `GET /auth/session`. POST,
   PUT, PATCH and DELETE need it in `X-CSRF-Token` (synchronizer token), in addition to `SameSite=Strict`.
3. **Argon2id from Node itself** (`crypto.argon2`, Node 24.7+), no native package. Parameters are OWASP's
   minimum: 19 MiB, 2 passes, 1 lane (about 50 ms). Hashes are PHC strings that carry their parameters, so the
   cost can be raised later. A test checks the implementation against the RFC 9106 test vector.
4. **Lockout and rate limit.** 5 wrong passwords or PINs in a row lock the account for 15 minutes (in the
   database). 20 failed sign-ins from one IP address in 15 minutes make that computer wait (in memory). Wrong
   username, wrong password and inactive account give the same answer and take the same time.
5. **Idle lock and PIN switch.** After `security.idle_lock_minutes` (a branch setting, default 5) without
   activity, the session is locked: it can only show its state, log out, or be unlocked. `POST /auth/switch`
   with a username and PIN unlocks the terminal or hands it to another user of the same branch. It always opens
   a new session and ends the old one. A PIN cannot open a session on its own; only a password can.
6. **No default password.** The first administrator is created by `npm run create-admin`, which prints a
   one-time password. Every user created by someone else must change the password before doing anything else
   (`PASSWORD_CHANGE_REQUIRED`, enforced by the API).

## Consequences

**Positive**
- No native build step on Windows or in Docker; no hashing dependency to keep patched.
- Every session and its end are on record (for the audit trail, #20).

**Negative / costs**
- The per-IP limit is in memory: a restart forgets it. The per-account lockout does not.
- Behind a reverse proxy, the API must trust it to see client IPs (`trust proxy`, with #22). Otherwise every
  client shares one limit.
- Two database reads per request (session, lock setting). This is fine on a LAN. Revisit if it shows in profiles.
