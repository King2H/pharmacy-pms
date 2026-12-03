# ADR-0004: Stock ledger, batches and lots, FEFO

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision owner:** King2H
- **Related:** Phase 1 §2.1 G1–G12, §7.4, §8.4

## Context

Inventory accuracy, batch traceability and expiry control are the core of the product. Medicines are
bought in packs and sold as packs, strips or single units. The same manufacturer batch can arrive more than
once at different costs.

## Decision

1. **Quantities** are integers in a product's **base unit** (smallest dispensable unit). Pack units have a
   fixed integer factor. No fractional stock.
2. **Batch** = product + manufacturer batch number + expiry date (recall and traceability identity).
   **Lot** = one receipt of a batch at one branch and one unit cost (cost layer).
3. `stock_movement` is the append-only ledger. `stock_balance` (lot × location) is updated in the same
   transaction and has `CHECK (qty_on_hand >= 0)`. A scheduled check re-derives balances from the ledger.
4. Posted documents and ledger rows are never updated or deleted: triggers block it, and the API's database
   role has no UPDATE/DELETE on them. Corrections are new documents referencing the original.
5. **FEFO** is the default allocation, as a pure, unit-tested policy function. Candidate lots are locked with
   `SELECT … FOR UPDATE` inside the sale transaction.
6. A lot is sellable only if: its location is sellable, its batch is not blocked or recalled, and
   `expiry_date >= business date`. This is checked at allocation time, never left to a background job.
7. A FEFO override to another *sellable* lot needs a permission and a reason, and is recorded.
8. Cost of goods sold is the actual cost of the lots consumed (specific identification).
9. Expiry given as month/year is stored as the last day of that month, with its precision recorded.

## Consequences

**Positive**
- Negative stock and expired sales are impossible by construction. Exact COGS and full traceability.

**Negative / costs**
- More rows per sale (lot allocations) and stricter data entry at receiving.

## Alternatives considered

- **Average cost per product:** loses the link between cost and batch.
- **Single batch table without lots:** cannot represent the same batch received at different costs.
