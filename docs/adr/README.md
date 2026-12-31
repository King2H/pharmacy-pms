# Architecture Decision Records

| ADR | Decision |
|---|---|
| [0001](0001-modular-monolith-pern.md) | Modular monolith on the PERN stack |
| [0002](0002-kysely-data-access.md) | Kysely for data access, node-pg-migrate for schema |
| [0003](0003-single-organization-branch-ready.md) | Single organization per installation, ready for branches (§5 outbox deferred until its first consumer) |
| [0004](0004-stock-ledger-batches-lots-fefo.md) | Stock ledger, batches and lots, FEFO |
| [0005](0005-lan-first-on-premises-deployment.md) | LAN-first on-premises deployment |
| [0006](0006-receipts-adapter-and-configurable-tax.md) | Receipts behind an adapter; configurable tax |
| [0007](0007-counter-dispensing-and-return-rules.md) | Counter, dispensing and return rules |
| [0008](0008-localization-amharic-calendars-etb.md) | Localization: Amharic default, two calendars, ETB |
| [0009](0009-authentication-sessions-argon2id.md) | Authentication: server-side sessions, built-in Argon2id, PIN switch (*Proposed*) |
| [0010](0010-authorization-permissions-roles-approvals.md) | Authorization: permission codes, editable roles, second-user approvals (*Proposed*) |
| [0011](0011-audit-trail-hash-chain.md) | Audit trail: append-only events in one hash chain (*Proposed*) |
| [0012](0012-web-shell-session-gate.md) | Web shell: one API client, a server-driven session gate, one navigation rule (*Proposed*) |
| [0013](0013-tax-regimes-and-fiscal-receipts.md) | Tax regimes: ready for VAT, every regime by setup; fiscal receipts through e-invoicing (*Proposed*) |
| [0014](0014-selling-prices-markup-caps-module-boundaries.md) | Selling prices as history, markup caps over cost, and module boundaries for commercial data (*Proposed*) |
| [0015](0015-module-public-interfaces.md) | Modules meet through public interfaces, with dependencies checked in CI (*Proposed*) |
| [0016](0016-one-source-of-truth-stock-value-cost.md) | One source of truth for stock, its value and the costs built on it (*Proposed*) |
| [0017](0017-attachments-in-the-database.md) | Attachments are kept in the database |
| [0018](0018-tailwind-css-design-system.md) | Tailwind CSS for the web app's design system |

Open: **D11**, the pilot pharmacy and the pharmacist and tax adviser who validate regulatory items R2–R12
(Phase 1 §3.3, [`docs/compliance-checklist.md`](../compliance-checklist.md)). Until then the system is built
for every tax regime (ADR-0013). Needed before milestone M5 (controlled medicines) and before go-live.

New decisions: copy the format of an existing ADR, status *Proposed* until the owner accepts it.
