# ADR-0013: Tax regimes: ready for VAT, every regime by setup; fiscal receipts through e-invoicing

- **Status:** Proposed
- **Date:** 2026-12-09
- **Decision owner:** King2H
- **Related:** #23 (D11), ADR-0006 (amended), Phase 1 §3.2 R4, R7–R9, R14, D4

## Context

No pilot pharmacy has been chosen yet (#23), and V1 must not wait for one. The product targets pharmacies in
Addis Ababa first. What is known today (to be confirmed by the tax adviser, #23):

- **VAT** (Proclamation No. 1341/2024): standard rate 15%; registration is mandatory above ETB 2,000,000 taxable
  turnover in 12 months, voluntary below. At about ETB 167,000 of sales a month, a typical Addis Ababa retail
  pharmacy is above it. Which medicines are exempt or zero-rated is in the VAT regulation and directives, not yet
  validated.
- Below the threshold, a pharmacy pays **turnover tax** or, if small, **presumptive tax** (category C). Rates and
  thresholds change by proclamation and directive.
- **Fiscal receipts:** VAT-registered businesses issue receipts through approved sales register machines.
  Directive No. 1142 on the electronic invoicing system makes a compliant sales register system mandatory for
  taxpayers keeping books, on a schedule the Ministry of Revenues sets. A sale is valid once registered with the
  Ministry, which returns a registration number and a QR code. At the time of writing no rollout schedule for
  retailers has been published.
- The controlled-medicine prescription form and register format (R4) have not been obtained.

## Decision

1. **Design for the strictest case, assume nothing.** Every tax feature is built as if the pharmacy were
   VAT-registered. The regime is never a default: it is chosen at setup (`docs/setup.example.json`) and can be
   changed later by an administrator, from a date, with an audit event:
   - `vat`: tax lines per product category (standard 15%, exempt, zero-rated), the seller's TIN and VAT number
     on every receipt and invoice, input VAT on purchases, a VAT summary report by Ethiopian or Gregorian month;
   - `turnover_tax`: prices include no VAT and receipts show no tax line; the turnover tax due is computed in
     reports from a dated rate;
   - `presumptive`: no tax lines; daily and annual sales summaries for the declaration.
2. **Rates, thresholds and categories are dated data**, never constants in code: VAT and turnover-tax rates,
   withholding-tax rate and purchase threshold, and each product's tax category. A change of law is a data
   change with an effective date; every document keeps the rate and amount it applied (ADR-0006 §1).
3. **Fiscal receipts through e-invoicing.** The `ReceiptIssuer` adapter of ADR-0006 gets a target: the Ministry
   of Revenues' electronic invoicing system (registration number and QR code on the receipt). Sales register
   machine hardware is supported only if a pilot requires it. Until the adapter is live, receipts are
   **internal** and labelled "not a tax receipt" in both languages. Whether a sale may be completed while the
   fiscal service is unreachable, and registered later, follows the accreditation rules (to be confirmed, #23).
4. **Go-live rule (replaces ADR-0006 §4):** a pharmacy set up as `vat` cannot leave trial mode until the fiscal
   adapter is accredited and active for it. `turnover_tax` and `presumptive` pharmacies can go live with internal
   receipts, if the tax adviser confirms it (#23).
5. **Controlled-medicine register (R4) from the ledger.** The register is a report built from the stock ledger
   per product and batch: date, document number, received from / issued to, prescriber and licence number,
   patient, special prescription serial number, quantity in and out, running balance, and who dispensed. Its
   columns and order are configuration, so the EFDA format can be matched when it is obtained, without a
   migration.
6. **Location and calendar:** business dates in `Africa/Addis_Ababa`; tax and fiscal-year reports by the
   Ethiopian fiscal year (Hamle 1) as well as by Gregorian period (R14).

## Consequences

**Positive**
- V1 work does not wait for a pilot: the same build serves a VAT-registered Addis Ababa pharmacy, a turnover-tax
  pharmacy and a small presumptive one.
- A change of rate or threshold is a dated data change; old documents keep their own figures.

**Negative / costs**
- VAT support (input VAT, the VAT report, TIN on documents) is built even if the first pilot does not need it.
- A VAT-registered pharmacy cannot go live until the e-invoicing adapter is accredited, which depends on the
  Ministry of Revenues' schedule.

## Open, for the tax adviser and pharmacist (#23)

Medicine VAT exemptions and zero-rating; turnover and presumptive tax rates and thresholds; withholding tax on
purchases; whether internal receipts are acceptable for non-VAT pharmacies; the e-invoicing accreditation path
for software; retention periods (R9); the EFDA controlled-medicine form and register (R4).

## Alternatives considered

- **Assume VAT for everyone:** wrong receipts for turnover-tax and presumptive pharmacies, which may not show VAT.
- **Assume no tax until a pilot is chosen:** the VAT work would arrive late and reshape documents already in use.
- **Sales register machine hardware first:** ties the product to device models while the Ministry moves to
  e-invoicing.
