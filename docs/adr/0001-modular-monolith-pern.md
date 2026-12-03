# ADR-0001: Modular monolith on the PERN stack

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision owner:** King2H
- **Related:** Phase 1 §7.1, §7.3, D1

## Context

The PMS serves one pharmacy at first and is built by a small team. The owner's Bookstore ERP already
proves a layered TypeScript monolith on the same stack. The PMS is a separate product, so it gets its own
repository and shares no code with the bookstore at runtime.

## Decision

1. One repository (`pharmacy-pms`), npm workspaces: `apps/api`, `apps/web`, `packages/shared`.
2. Runtime: Node.js 24 LTS, TypeScript strict, Express 5, PostgreSQL 18, React 19 + Vite.
3. One API process and one database (modular monolith). Modules: auth, users, settings, catalog,
   suppliers, purchasing, inventory, batches, pos, prescriptions, patients, finance, reports, audit, backup, sync.
4. Layers inside each module: routes → controller → service (owns the transaction) → policy (pure domain
   rules) → repository (the only SQL). Each layer calls only the one below it.
5. Only the `inventory` module writes stock tables. Other modules call its service functions.
6. Request/response contracts are zod schemas in `packages/shared`. OpenAPI is generated from them.

## Consequences

**Positive**
- Simple to deploy and operate on one small server. Module boundaries allow later extraction.
- Patterns are already known to the owner from the Bookstore ERP.

**Negative / costs**
- Module boundaries are enforced by review and lint rules, not by process isolation.

## Alternatives considered

- **Microservices:** operational cost far beyond a single-site pharmacy.
- **Fork the Bookstore ERP:** carries bookstore domain code and multi-tenancy the PMS does not need.
