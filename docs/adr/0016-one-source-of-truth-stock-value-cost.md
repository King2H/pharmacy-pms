# ADR-0016: One source of truth for stock, its value and the costs built on it

- **Status:** Proposed
- **Date:** 2026-12-11
- **Decision owner:** King2H
- **Related:** #83, ADR-0004 (stock ledger, FEFO), ADR-0015 (module interfaces); Phase 1 G12, G26

## Context

Many features ask what a branch holds and what it is worth. M2 and M3 brought in receiving, transfers,
adjustments, counts, expiry, FEFO, valuation and reorder suggestions. M4 adds sales and returns, and M6 adds the
management P&L. Every place that works out "how much", "how much may be sold" or "what did it cost" separately is
a place where figures can disagree: the shelf report says one quantity, the reorder list another, and COGS a third.
Before #83, the reorder suggestions repeated the rule for held-back stock in their own SQL. The planned
`sale_line_lot` keeps a unit cost next to the movement that already carries it.

## Decision

1. **Quantities come only from the stock ledger.** `stock_movement` is the record; `stock_balance` is derived from
   it in the same transaction (ADR-0004), and the reconciliation proves they agree. No module stores an on-hand
   figure of its own. What a branch holds is read through one interface in `modules/inventory`
   (`findStockPositions`: lot, location, batch state and cost).
2. **What counts is decided only by the stock policy.** `stock.policy.ts` holds the rules: held back
   (`stockRestriction`), sellable (`isSellable`), usable (`isUsable`, which counts towards the reorder level), and
   may leave (`mayLeave`). Repositories return positions, and SQL never re-states these rules. FEFO, the reorder
   suggestions, low-stock alerts and the exit checks all ask the policy.
3. **Value is quantity times the lot's cost.** A lot has one cost for life (specific identification, G12).
   Valuation now or at any past date is the ledger's quantities at those costs, and nothing is stored. Money uses
   `Money`, never floating point.
4. **Financial figures built on stock are derived from movements.** COGS, stock write-offs (adjustments, disposals,
   count differences), supplier-return values and inventory value are sums of movement rows (`qty_delta` ×
   `unit_cost`) by movement type, never entered or stored a second time.
   - A document may keep a copy for its own printout, such as `sale_line_lot.unit_cost` on the receipt. Such a copy
     is written in the same transaction from the same allocation, and a test checks it against the movements.
   - The management P&L (M6, G26) reconciles to the ledger by construction.
5. **Money owed is a separate ledger, linked to stock.** Payables, and later receivables, keep their own documents
   (invoices, payments, credit notes), because what is owed is not what is held. Where they meet stock (a goods
   receipt, a return to the supplier, a sale), one transaction posts both. The stock side keeps the costs, and the
   money side refers to the stock document.

## Consequences

- Figures agree everywhere by construction. Tests check the seams: the reorder list and the alert against the same
  positions, the valuation total against the sum of movements, and later the P&L against the movements.
- A new rule about what may be sold or counted changes one function, and every feature follows it.
- Drafts reserve nothing. A held sale (#91) keeps only units and quantities; stock and prices are read again when it
  is recalled and checked in the sale's transaction, so no second "reserved" figure exists to drift from the ledger.
- Corrections are movements too. A void (#92) puts each sold lot back at the cost it left at, and a customer return
  brings lots back at the original lots' cost, so a sale and its reversals net to zero COGS in the ledger. Refunded
  cash is a `refund` movement of the shift that paid it out, so the shift's expected cash follows from its records.
- Money owed works the same way. A credit customer's balance (#93) is read from the credit sales, voids and credit
  refunds (`customer_credit_entry`), never kept as a column, so the limit check, the counter and the statement agree.
- A closed business day (#94) keeps no totals of its own either: its report is read from the day's documents, and
  because nothing can be dated into a locked day, it reads the same every time.
- The controlled drug register (#114) is not a second book kept beside the ledger, as paper registers are. It is a
  view of `stock_movement` for controlled products, grouped by document and batch, so its closing balance is what the
  branch holds and it cannot disagree with the stock. Intra-branch moves net to zero per document and drop out.
- The management P&L (#130) stores nothing either. Net sales come from the sale and return lines, cost of sales
  and stock losses from the `stock_movement` rows of the period at each lot's cost, expenses from the expense
  documents; a test checks that what left stock in the period at cost equals cost of sales plus stock losses, and
  every line opens on the documents behind it.
- Reading positions and filtering in TypeScript costs more than one aggregate SQL query. At one pharmacy's volumes
  (thousands of products, a few lots each) this is milliseconds. If it ever is not, a policy-shaped SQL function can
  be generated from the same rules and tested against them.

## Alternatives considered

- **Stored running totals per product** (on-hand, value) updated by triggers: fast to read, but one more figure
  that can drift from the ledger, and it still needs the policy to say what is sellable.
- **Average cost** for valuation and COGS: simpler arithmetic, but it would contradict batch tracking and exact
  lot COGS (G12), and need a second costing table.
- **Each module computes what it needs:** fastest to write, and how ERP figures drift apart.
