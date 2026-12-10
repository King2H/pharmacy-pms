# ADR-0014: Selling prices as history, markup caps over cost, and module boundaries for commercial data

- **Status:** Proposed
- **Date:** 2026-12-09
- **Decision owner:** King2H
- **Related:** #40, FR-PRD-5, FR-PRD-6, R11, ADR-0004 (stock ledger), ADR-0013 (tax)

## Context

A pharmacy changes selling prices often, sometimes ahead of time (a supplier announces an increase). Sales must
show the price that was in force when they were made, and an inspector or owner must be able to see who changed
a price and when. Some medicines may be subject to a maximum retail markup (R11, not yet confirmed). Costs come
from goods receipts (M2), which do not exist yet. Minimum stock and reorder levels differ by branch.

The catalogue module already holds products, units and barcodes. Putting prices, caps and stock levels there
would make it the owner of every rule about a product and the bottleneck of every later milestone.

## Decision

1. **A price is history.** `product_price` rows are never changed or deleted. A new price is a new row with the
   moment it starts; the price in force is the latest uncancelled row that has started. A price cannot start in
   the past. A price that has not started may be cancelled (recorded, not deleted). The database enforces this
   (trigger, `REVOKE DELETE`, check constraints), not only the API.
2. **A later start date is a business date.** It starts at the beginning of that day in the branch's time zone.
   Today, or no date, means at once.
3. **Prices apply to every branch in V1.** A branch column is added when a pharmacy needs prices that differ by
   branch; the history model does not change.
4. **Prices are per sellable unit**, as entered on the shelf (ADR-0013 decides how tax is shown). The screen shows
   the price per base unit so a pack dearer per tablet than single tablets is noticed.
5. **Markup caps are over cost, per product category**, in their own table owned by pricing. A price above the cap
   warns or is refused by the setting `pricing.markup_cap_mode`. The rule is a pure function in
   `packages/shared/src/pricing.ts`, shared by the API and the web. Cost reaches pricing through one port
   (`modules/pricing/costs.ts`); until receiving exists it knows no cost and the answer says the cap was not
   checked, instead of guessing.
6. **Module boundaries.** `catalogue` owns what a product *is* (products, units, barcodes, reference lists);
   `pricing` owns what it *sells for* (prices, caps); `inventory` owns what a branch *holds and needs* (stock
   levels now, the stock ledger later). Dependencies point one way: pricing and inventory may read catalogue
   through its public interface; catalogue never imports them. The web follows the same split:
   `features/pricing` and `features/inventory` provide sections that the app layer adds to the product page
   (ADR-0015).

## Consequences

- Price changes are cheap to audit and to reconstruct for any past sale.
- A mistaken price is corrected by a new price, not an edit; a mistaken scheduled price is cancelled.
- When receiving lands, only `costs.ts` changes for caps to be enforced; receiving also warns when a new cost
  makes a current price fall below cost (Phase 1 §6, goods receipt).
- Per-branch prices need a migration and a precedence rule (branch over organization) when they are needed.

## Implementation notes (#55)

- `costs.ts` reads inventory's `findLatestCosts`: the newest lot with a cost (source receipt or opening; bonus lots
  at no cost and finds do not count), over every branch, as prices are the organization's. Pricing now depends on
  inventory; inventory never imports pricing, and purchasing (which uses both) stays downstream of them.
- The goods receipt keeps its warnings at the receiving desk (cost change beyond
  `purchasing.cost_change_warn_percent`, a selling price below the new cost). The follow-up is a **price review**
  list owned by pricing, derived rather than written by receiving: a product is listed when its latest cost
  arrived after the latest price set for it or its latest "keep prices" decision, and `priceReviewReasons`
  finds a reason (cost moved by `pricing.review_cost_change_percent` or more, below cost, above the cap, a sellable
  unit without a price). A first cost alone is no reason, so loading opening stock does not flood the list.
  "Keep prices" is recorded in `price_review` (append-only) with the cost it was weighed against, refused with
  `COST_CHANGED` if a newer cost has arrived meanwhile.
- Purchase history and the cost trend per branch come from posted goods receipt lines (purchasing). With one branch
  the branch's last cost and pricing's last cost are the same; with several, pricing uses the newest at any branch
  until per-branch prices are needed.

## Alternatives considered

- **One current-price column on the unit, plus an audit log:** simpler reads, but the price at a past moment has to
  be rebuilt from the audit trail, and scheduled prices need a separate mechanism.
- **Caps on the reference table `product_category`:** couples the generic reference-list screens to a pricing rule.
