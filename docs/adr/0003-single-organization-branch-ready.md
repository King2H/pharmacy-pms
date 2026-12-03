# ADR-0003: Single organization per installation, ready for branches

- **Status:** Accepted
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
5. Every business transaction writes an `outbox_event` row in the same transaction (stored, not sent, in V1).

## Consequences

**Positive**
- Branch synchronization (V2) can be added without changing keys or document identity.

**Negative / costs**
- Serving several unrelated pharmacies from one server would need a new decision.

## Alternatives considered

- **Multi-tenant with row-level security now:** complexity with no V1 user.
