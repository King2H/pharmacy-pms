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

### Implementation notes (#51)

- `stock_balance` is written only by an `AFTER INSERT` trigger on `stock_movement` that runs as the owner; the API's
  role may only read it. The trigger updates the balance row first and inserts only for a new lot and location:
  PostgreSQL checks `qty_on_hand >= 0` on a row to insert before `ON CONFLICT` is considered, so an outgoing movement
  must never take the insert path.
- A movement's lot and location must belong to its branch (trigger). `ledger:check` re-derives every balance from the
  ledger and lists the differences; it is the scheduled check of point 3.
- Other modules post through the inventory module's port (`receiveStock`, `postMovements`); none writes these
  tables itself.

### Implementation notes (#53)

- A goods receipt line becomes one lot whose cost is the paid amount over every unit received, bonus included (G11).
  With `purchasing.bonus_dilutes_cost` off it becomes two lots of the same batch: the paid units at the invoiced cost
  and the bonus at no cost. The receipt line keeps both (`lot_id`, `bonus_lot_id`) for traceability.
- Expired stock is never received; a receipt is checked against the business date when it is posted, not when its
  draft was saved.

### Implementation notes (#63)

- A stock transfer moves the same lot from one location of the branch to another: a `transfer_out` and a
  `transfer_in` movement per line, both at the lot's cost, so the branch's stock value is unchanged. No new lot is
  made, so FEFO and traceability follow the lot wherever it is.
- Stock that may not be sold (expired, blocked, recalled) never goes to a sellable location; leaving quarantine is
  a release and needs `batches.block`.

### Implementation notes (#64)

- `batch.status` is the organization's: a block or recall stops the batch at every branch at once. A recall moves the
  stock of the branch it is entered at to that branch's default Quarantine (`RCL` movements at the lots' cost).
- One exit rule (`inventory/stock.policy.ts`) for every document that takes stock out: expired, recalled, blocked or
  quarantined stock leaves only by a supplier return or a disposal, and within the branch moves only into Quarantine.
  Since #64 that also holds for transfers: a blocked or expired lot no longer goes from Quarantine to the store.
- A recalled batch is never released: a recall is the end of a batch's life at the pharmacy (trigger).

### Implementation notes (#65)

- Adjustments post `adjustment` movements at the lot's cost, and follow the exit rule: held-back stock is not
  adjusted out (only a disposal, a supplier return or, later, a count takes it), and held-back stock added goes only
  into Quarantine. Found stock of a batch the branch has no lot of is a new lot (source `found`) costed at the
  product's last bought cost at the branch, so a find cannot set its own value; 0 if it was never bought.

### Implementation notes (#66)

- A count posts `count` movements at the lot's cost, one per line whose count differs from what the ledger held when
  that line was counted. That figure is today's balance less the movements on the lot and location since the line was
  counted, so selling goes on during a count and the variance still holds. A line whose stock went down since by more
  than the count found cannot be posted (`STOCK_COUNT_NOT_VALID`): the count is sent back for that lot to be counted
  again. Counts are physical truth, so they correct held-back stock too; the exit rule governs documents that move
  stock out, not the record of what is there.
- Timestamps that reconcile a count with the ledger are transaction start times (`now()`), so a sale whose
  transaction began before a lot was counted but committed after is treated as before it. Counting a lot while it is
  being sold is rare and gives at most a variance of that sale, which the reviewer sees.

### Implementation notes (#68)

- Held-back stock leaves the pharmacy from Quarantine only: a disposal (`DSP`, `disposal` movements) or a return to
  the supplier (`SUR`, `supplier_return` movements), both at the lot's cost, numbered and never changed once posted
  (triggers). Stock still in the store or the dispensary is moved to Quarantine first, so every write-off passes the
  same place and the same review.
- A disposal names its method, the day it was done (not after the business date), two to six witnesses and the
  authority's reference; the printed record carries their signatures.
- A lot goes back only to the supplier whose goods receipt brought it in. Opening or found stock has no receipt and
  may go back to any supplier: its credit is settled outside the system and the return shows it as still owed.
- The credit note is raised by payables (`creditSupplierReturn`) in the same transaction: goods at cost plus their
  share of the receipt invoice's VAT, capped at what is still unpaid on that invoice. What the cap leaves out is shown
  on the return as still owed by the supplier.

### Implementation notes (#69)

- Stock is valued at the lots' cost: a lot keeps one cost for life, so its value is its quantity times that cost,
  exactly, and every total is a sum of lots. Nothing is stored: now comes from the balances, a past date from the
  sum of the movements up to and including that business date. Both give the same figures for today (tested by
  grouping, with the reconciliation). Valuation is by business date, so a movement belongs to the day it was posted
  for, whenever its transaction ran.

### Implementation notes (#70)

- FEFO is `allocate` in `fefo.policy.ts`, pure: sellable stock only (`isSellable`), nearest expiry first, then the
  earliest received, then by lot and location so the pick is always the same. Whole base units; a line may take
  several lots, each at its own cost. A chosen lot is taken first and FEFO fills the rest.
- Decision 5 named `SELECT … FOR UPDATE`; the API's database role has no UPDATE on the ledger tables (decision 4),
  so it cannot take row locks there. `allocateStock` takes a transaction-scoped advisory lock per branch and product
  instead, in a fixed order (no deadlocks between two sales), before it reads the candidates. Two counters selling
  the last unit: the second waits for the first to commit, then sees nothing left (tested). Every writer that takes
  stock out of a sellable location must keep posting through `postMovements`; the balance's `CHECK` stays the last
  guard.
- `allocateStock(tx, actor, request)` is the service other modules call inside their own transaction (the POS sale
  in M4); it returns the allocations and the caller posts the movements. An override (decision 7) is a chosen lot
  other than the one FEFO picks first: it needs `inventory.fefo_override` and a reason, and is logged as
  `stock.fefo_override` (the document, the lot FEFO would have taken, the quantity). Choosing the FEFO lot anyway is
  no override. A chosen lot that is expired, recalled, blocked, quarantined or not at a sellable location is refused
  (`LOT_NOT_SELLABLE`) whatever the permission; not enough sellable stock is `INSUFFICIENT_STOCK` with what is there.
- `stockOut.test.ts` is the epic's matrix: expired, recalled, blocked and quarantined stock against a sale (FEFO and
  override), an adjustment, a move back onto the shelf, a return to the supplier and a disposal. Only the last two
  take it out, and only from Quarantine.

## Consequences

**Positive**
- Negative stock and expired sales are impossible by construction. Exact COGS and full traceability.

**Negative / costs**
- More rows per sale (lot allocations) and stricter data entry at receiving.

## Alternatives considered

- **Average cost per product:** loses the link between cost and batch.
- **Single batch table without lots:** cannot represent the same batch received at different costs.
