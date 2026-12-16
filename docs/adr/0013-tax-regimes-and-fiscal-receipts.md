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

7. **Administrators switch it in Settings: one regime, a few independent switches.** Not one on/off per tax:
   a pharmacy is in exactly one regime at a time, and separate switches would allow combinations the law does
   not (VAT and turnover tax together).

   | Setting | Values | Rule |
   |---|---|---|
   | Tax regime | `vat` / `turnover_tax` / `presumptive` | One choice, from an effective date |
   | VAT rate, turnover-tax rate | e.g. 15%, from a date | Dated rates; issued documents keep theirs |
   | Product tax category | standard / exempt / zero-rated | Per product or product class |
   | Withholding tax on purchases | on/off, rate, threshold, from a date | Independent of the regime |
   | TIN and VAT registration number | text | Printed on documents when the regime needs them |
   | Fiscal receipts (e-invoicing) | off / on | On only once the adapter is active; until then receipts say "not a tax receipt" |
   | Prices entered | including tax / excluding tax | How shelf prices are entered at the counter |

   Guards:
   - Every change takes an **effective date**: never in the past, and documents already issued keep the rules
     they were made under. A regime change starts on the first day of a tax period (Ethiopian or Gregorian
     month, as the tax adviser confirms), so no period's reports mix two regimes.
   - A change of regime, a rate or fiscal receipts needs `settings.manage` **and a second user's approval**
     (`verifyApproval`, ADR-0010), with a reason; it is always an audit event (ADR-0011).
   - Fiscal receipts cannot be switched **off** for a `vat` pharmacy that has gone live.
   - Settings are organization-wide (one taxpayer, one TIN, ADR-0003); a branch cannot override them.

### Implementation notes (#54)

- Withholding on purchases is three organization settings for now: `payables.withholding_enabled` (off by default),
  `payables.withholding_rate_percent` (3) and `payables.withholding_threshold` (ETB 20,000 before VAT). The defaults
  are placeholders to confirm with the tax adviser (#23). They are not yet dated: each payment stores the rate it
  applied (`supplier_payment.withholding_rate`) and each allocation the amount withheld, so a later change leaves
  past payments as they were. Dated rates and the second-person approval of rule 7 come with tax configuration (M6).
- A payment withholds the rate on the VAT-free share of what it settles on each invoice that reaches the threshold
  (`withholdingOn` in `@pms/shared`). The withheld amount settles the invoice; the supplier is paid the rest.
- Input VAT is recorded per supplier invoice (`supplier_invoice.tax_amount`, entered on the goods receipt as printed);
  lot costs stay before VAT. For a pharmacy that is not VAT-registered that VAT is part of its cost; costing it into
  lots is left to tax configuration (M6).

### Implementation notes (#87)

- Sales read the regime from setup for now: `organization.vat_registered` (VAT on standard-rated goods) or not (no
  tax lines). The VAT rate is the organization setting `tax.vat_rate_percent` (15, to be confirmed, #23). Shelf
  prices include VAT; each sale line keeps its tax category, the rate and the tax included in it (`sale_line`), so a
  later change of rate leaves issued sales as they were. Turnover tax and presumptive tax add no lines.
- Dated rates, the regime from an effective date and the second-person approval of rule 7 come with tax
  configuration (M6), as for withholding.

### Implementation notes (#129)

- Migration 0043 makes the rules dated: `tax_regime` (from a date, with the reason and approval), `tax_rate` (VAT,
  turnover tax, withholding with its threshold) and `product_tax_category` (`product_tax_category_on(product, day)`).
  The first rows start on 2000-01-01 and come from what was there: `organization.vat_registered`, the settings
  `tax.vat_rate_percent`, `payables.withholding_rate_percent` and `payables.withholding_threshold`, and
  `product.tax_category`, which are then dropped. Rows are never updated; the database refuses to delete one that
  has started (`current_date`), and the API refuses a change before tomorrow (`TAX_CHANGE_DATE`), a second change
  of the same kind on the same day (`TAX_CHANGE_EXISTS`) and a withdrawal once started (`TAX_CHANGE_STARTED`).
- Rule 7: the regime and rates change with `settings.manage` and a second user's approval with a reason
  (`approval.granted`, `tax.regime_scheduled`, `tax.rate_scheduled`, `tax.change_withdrawn`); a regime starts on the
  first day of a Gregorian or Ethiopian month. A product's category changes with `catalog.manage` and a reason,
  without approval (`product.tax_category_scheduled`): it follows the authority's lists rather than a decision.
- Sales apply the regime, the VAT rate and the categories in force on the business date; the sale line keeps them
  and returns use them. Payments withhold at the rule in force on the payment date; `payables.withholding_enabled`
  stays a setting.
- `GET /tax/summary` (organization-wide) is a working summary for the adviser, not a return: VAT by rate and
  category, input VAT (supplier invoices less credit notes, plus expenses), turnover tax rounded per day, and sales
  totals for presumptive taxpayers. Fiscal receipts (rules 3–5) remain to be done.

## Consequences

**Positive**
- V1 work does not wait for a pilot: the same build serves a VAT-registered Addis Ababa pharmacy, a turnover-tax
  pharmacy and a small presumptive one.
- A change of rate or threshold is a dated data change; old documents keep their own figures.
- An administrator adapts the system to the pharmacy's tax status in Settings, without a new version, and
  every change is approved by a second person and audited.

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
