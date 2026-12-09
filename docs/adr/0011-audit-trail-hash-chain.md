# ADR-0011: Audit trail: append-only events in one hash chain

- **Status:** Proposed
- **Date:** 2026-12-09
- **Decision owner:** King2H
- **Related:** Phase 1 FR-AUD-1, FR-AUD-2, §7.6, §8.7; ADR-0009, ADR-0010; issue #20

## Context

Inspectors and owners must be able to trust the record of who did what: sign-ins, access changes, settings and,
later, every business document. Whoever runs the server has the database owner's password, so rights alone
cannot prove nothing was changed. The record must show tampering, not merely make it hard.

## Decision

1. **One table, one chain.** `audit_event` holds every event. Each stores `prev_hash` (the hash of the event
   before it, 32 zero bytes for the first) and `hash = sha256(prev_hash || canonical JSON of the event)`. The
   canonical JSON has sorted keys and covers time, user, branch, action, entity, data and IP. The API
   computes the hash; `npm run audit:verify` recomputes all of them in Node, so the check does not rely on
   anything inside the database.
2. **Written in the transaction of the change** (`recordAuditEvent(tx, …)`): the change and its event commit
   together or not at all.
3. **One writer at a time.** A one-row `audit_head` holds the last hash. A writer locks it
   (`audit_chain_head()`) until its transaction ends, so concurrent transactions take turns and the chain
   cannot fork. Under REPEATABLE READ a moved head is a serialization failure, never a fork. A trigger checks
   each new event follows the head, then moves it. The head also reveals events cut off the end.
4. **Append-only, for everyone.** Triggers refuse UPDATE, DELETE and TRUNCATE of events, the owner included. The
   API's role may only insert and read events; the head and the numbering are out of its reach. Only an owner
   disabling the triggers can change history, and verification then finds where.
5. **Actions are a registry** (`AUDIT_ACTIONS` in `packages/shared`), never renamed or reused. Data never
   contains passwords, PINs or tokens.

## Consequences

**Positive**
- A changed, removed or reordered event, or a cut-off end, is found and located by `audit:verify`.
- `GET /audit-events` (permission `audit.view`) gives each event's hashes, so an auditor can check a copy.

**Negative / costs**
- Audited transactions are serialized from their audit write to their commit. Write the event last, after slow
  work. Fine at pharmacy scale; revisit with per-branch chains if it ever shows.
- An owner who rewrites the whole chain from the first changed event and the head is not detected by the chain
  alone. Countermeasure, later (backups, #22 and after): keep the head hash outside the database (printed day
  close, off-site backup) and compare.
- Rolled-back transactions leave gaps in `seq`. The chain, not the numbers, is what is checked.
