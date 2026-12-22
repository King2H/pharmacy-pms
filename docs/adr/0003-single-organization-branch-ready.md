# ADR-0003: Single organization per installation, ready for branches

- **Status:** Accepted; §5 amended on 2026-12-22 (see *Amendment*)
- **Date:** 2026-12-03
- **Decision owner:** King2H
- **Related:** Phase 1 §7.1, §7.10, D10

## Context

V1 is one pharmacy. The brief requires multi-branch capability in the foundation, not multi-tenant SaaS.

## Decision

1. One installation serves one organization. No tenant column and no tenant row-level security.
2. Every branch-owned table has `branch_id`. The branch always comes from the authenticated session, never
   from client input.
3. Master data (products, generics, suppliers, users) is organization-wide. Stock, sales, shifts and
   documents are branch-owned.
4. Primary keys are `uuid DEFAULT uuidv7()`. Document numbers are per branch, per type, per year, gapless.
5. ~~Every business transaction writes an `outbox_event` row in the same transaction (stored, not sent, in V1).~~
   Deferred until its first consumer: see *Amendment*.

## Consequences

**Positive**
- Branch synchronization (V2) can be added without changing keys or document identity.

**Negative / costs**
- Serving several unrelated pharmacies from one server would need a new decision.

## Amendment (2026-12-22): §5 outbox deferred

**Why.** §5 was accepted but never built: no `outbox_event` table or code exists. An outbox that nothing reads would
store unread, untested copies of business data, patient data among them, in every transaction and every backup.
Nothing is lost by waiting: UUIDv7 keys (§4) and posted documents that never change already give a later outbox
stable identities to refer to.

**Decision.** The outbox is introduced together with its first approved consumer, and only for the event types that
consumer needs. Likely first consumers: a fiscal e-invoicing adapter (ADR-0013) if the tax ruling requires
asynchronous submission (#23), regulatory reporting found mandatory, an accounting feed, notifications, then branch
synchronisation (Phase 1 §7.10).

**Requirements when it is introduced:**

- Written in the same transaction as the business change (`withTransaction`); a rolled-back change writes no event.
- Event types are registered in `packages/shared` as versioned contracts (`type`, `version`).
- Payload: identifiers and the fields the consumer needs. No patient-identifying or clinical data unless the consumer
  needs it and the data-protection review (Personal Data Protection Proclamation No. 1321/2024, to be validated) allows it.
- Ordered per aggregate; delivered at least once by an in-process dispatcher (no message broker); consumers are
  idempotent by event id; retries with backoff.
- States: pending, delivered, failed (attempts, last error), dead after N attempts. Backlog age and failures are shown
  on the system status page with a banner past a threshold; an administrator may re-queue failed events (audited).
- Delivered events are purged after an agreed period (the documents stay the source of truth); failed ones are kept
  until resolved. The table is readable only by the dispatcher, and is included in backups.
- Tests: rollback writes nothing, a duplicate delivery has no second effect, the backlog banner appears.

**Consequences.** The Phase 1 notes on the outbox (§7.10 and the `outbox_event` table) describe the design to use
when a consumer arrives, not V1 behaviour.

## Alternatives considered

- **Multi-tenant with row-level security now:** complexity with no V1 user.
