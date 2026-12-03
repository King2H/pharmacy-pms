# ADR-0002: Kysely for data access, node-pg-migrate for schema

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision owner:** King2H
- **Related:** Phase 1 §7.1, ADR-0001

## Context

Stock allocation needs exact control of SQL (row locks, ordering by expiry). Reports need hand-written SQL.
Both must still be type-checked.

## Decision

1. All SQL goes through Kysely in repository files. Parameters only, never string interpolation of input.
2. Migrations (`node-pg-migrate`) are the only source of schema truth. No DDL at runtime.
3. Database types are generated from the migrated schema (`npm run db:types`); CI checks they are current.
4. Migrations are forward-only and run as the owner role. The API connects as a separate least-privilege role.

## Consequences

**Positive**
- Typed queries with full SQL control. No ORM magic around locking.

**Negative / costs**
- More SQL written by hand than with an ORM.

## Alternatives considered

- **Prisma / TypeORM:** weaker control over locking and complex reporting queries.
