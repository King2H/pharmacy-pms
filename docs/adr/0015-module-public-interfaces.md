# ADR-0015: Modules meet through public interfaces, with dependencies checked in CI

- **Status:** Proposed
- **Date:** 2026-12-09
- **Decision owner:** King2H
- **Related:** #49, ADR-0001 (layers), ADR-0014 (catalogue, pricing, inventory)

## Context

The system is a modular monolith: one deployable, split into modules by business area (catalogue, pricing,
inventory, and in M2 suppliers, purchasing, receiving and payables). Each issue is delivered as a vertical slice
(database, API, screen, tests), and each module keeps thin layers inside (ADR-0001).

By the end of M1 the API modules depended on each other one way, but through deep imports into each other's
repository and service files, so any file was effectively public. In the web app, the catalogue's product page
imported the pricing and inventory sections while pricing imported catalogue: a cycle. Nothing stopped either
from growing as purchasing, receiving and payables arrive, and those modules all need catalogue, inventory and
suppliers.

## Decision

1. **Every module has a public interface**, `index.ts` at its root (`apps/api/src/modules/<m>/index.ts`,
   `apps/web/src/features/<f>/index.ts`). Another module, the app shell, middleware and scripts import only from
   it. What is not exported there may change without notice to other modules.
2. **ESLint enforces it** (`tools/eslint/module-boundaries.js`, rule `boundaries/public-interface`). Tests may reach
   inside a module.
3. **Dependencies point one way and are declared.** `apps/api/src/tests/architecture.test.ts` and
   `apps/web/src/app/architecture.test.ts` hold the allowed dependencies of each module and fail on an undeclared
   dependency, an undeclared module, or a cycle. Adding a dependency is a design decision made in review.
   The direction: shared kernel (`@pms/shared`, `audit`, `organization`, `settings`, `access`) → `catalogue` →
   `pricing`, `inventory` → (M2) `purchasing`, `receiving`, `payables`.
4. **Upstream modules do not import downstream ones.** When a downstream module adds to an upstream screen (prices
   and stock on the product page), the upstream page offers a slot (`ProductSection`) and the app layer fills it
   (`apps/web/src/app/productSections.tsx`). On the API, an upstream module that needs a downstream fact asks
   through a port it owns, as pricing does for costs (`modules/pricing/costs.ts`).
5. **Modules share the database, not tables.** Each table has one owning module that writes it; others read it
   through the owner's public interface (for example `productExists` from catalogue).

## Consequences

- A module's internals can be refactored without touching other modules; review sees every new coupling as a
  change to the allowed-dependency map.
- A module can later be moved into its own package or service along its interface, if that is ever needed.
- A little ceremony: a function another module needs is exported from `index.ts` on purpose.

## Alternatives considered

- **Layer-first folders** (all controllers together, all repositories together): hides business areas and couples
  every feature to every other.
- **Pure vertical-slice architecture** (one folder per use case, no shared domain code): good for independent
  CRUD screens, but stock ledger, FEFO and costing rules must be shared by receiving, sales, transfers and
  adjustments; duplicating them per slice is how quantities drift apart.
- **Separate packages per module now:** enforced by the package manager, but adds build and versioning cost before
  any module needs to be deployed on its own.
- **A third-party boundaries plugin:** the rule is twenty lines; a local rule avoids a dependency.
