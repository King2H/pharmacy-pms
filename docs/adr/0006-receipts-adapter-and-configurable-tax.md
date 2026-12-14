# ADR-0006: Receipts behind an adapter; fiscal device integration later

- **Status:** Accepted; §4 amended by [ADR-0013](0013-tax-regimes-and-fiscal-receipts.md)
- **Date:** 2026-12-03
- **Decision owner:** King2H
- **Related:** Phase 1 §3.2 R7–R8, D4

## Context

VAT-registered businesses in Ethiopia are required to issue receipts through tax-authority-approved
sales register machines, and e-invoicing is being introduced. The exact obligation for each client must be
validated. Tax regimes differ between pharmacies (VAT, turnover tax, presumptive tax).

## Decision

1. Tax is configuration: off (0%) by default; rates are dated data; each product has a tax category
   (standard, exempt, zero); every document stores the rate and amount applied.
2. V1 prints an **internal receipt**. When fiscal mode is not active it is labelled as such.
3. Receipt issuing goes through a `ReceiptIssuer` interface, so a fiscal device or e-invoice adapter can be
   added without changing sales logic.
4. If the pilot pharmacy is VAT-registered, fiscal integration moves into V1 scope before go-live.
   *Amended by ADR-0013: every pharmacy set up as VAT-registered needs the fiscal adapter before go-live;
   the adapter targets the Ministry of Revenues' electronic invoicing system.*

### Implementation notes (#90)

- `ReceiptIssuer` (`apps/api/src/modules/sales/receiptIssuer.ts`) issues a sale's receipt in the sale's own
  transaction; `sale_receipt` keeps the issuer and, for a fiscal one, the registration number and QR code. V1 has the
  `internal` issuer only.
- Receipts are HTML printed by the browser (G29), 58 mm or 80 mm. Each print is recorded first; every print after
  the first is marked COPY and audited.

## Consequences

**Positive**
- Serves every tax regime with one build. Fiscal integration does not touch the sales core.

**Negative / costs**
- VAT-registered clients cannot use the system alone for tax receipts until the adapter exists.

## Alternatives considered

- **Build fiscal integration first:** blocked on device choice and authority approval; delays the core.
