# Compliance validation checklist (pilot pharmacy)

Issue #23, decision D11. Phase 1 §3.2–3.3 (`docs/phase1-requirements-and-architecture.md`).
Fill in during the meetings. Where an answer changes a decision, it goes into an ADR. Answers that are only
configuration become settings for the pilot.

Until these are answered, the system is built for all three tax regimes (VAT, turnover tax, presumptive), with
VAT as the design target and the regime chosen at setup ([ADR-0013](adr/0013-tax-regimes-and-fiscal-receipts.md)).
Each answer below either confirms a default or becomes dated configuration.

## A. The three decisions in #23 (owner)

| # | Question | Answer | Date |
|---|---|---|---|
| A1 | Pilot pharmacy: name, town, licence number, outlet type (pharmacy / drug store / rural drug vendor) | | |
| A2 | Is the pilot VAT-registered (above ETB 2,000,000 a year, Proclamation 1341/2024)? If **yes**, it goes live only with the e-invoicing adapter (ADR-0013 §4). If **no**: turnover tax or presumptive (category C)? | | |
| A3 | Licensed pharmacist who validates R2–R6, R9–R12 (name, licence number) | | |
| A4 | Tax adviser who validates R7–R9 (name, firm) | | |
| A5 | Controlled-medicine **prescription form** and **register format** obtained (copies or photos attached, R4) | | |

## B. For the pharmacist

| Item | Question | Answer / source | Becomes |
|---|---|---|---|
| R1 | Who licenses and inspects retail outlets in the pilot's region: EFDA or the regional health bureau? What licence details must appear on receipts and documents? | | Settings and document layout |
| R2 | Current outlet categories and which product classes each may sell. What qualification each must have to dispense (pharmacist, druggist)? | | Outlet-type setting; product-class rules |
| R3 | Prescription-only medicines: how many days is a prescription valid? Which fields are required? How long must prescriptions be kept, and on paper or as images? | | `prescription validity days`; required fields; retention |
| R4 | Controlled medicines: the special prescription form (serial numbers?), the register's columns, how often reports go and to whom, refill rules, who may dispense | | Controlled register report; M5 |
| R5 | Expired and damaged medicines: the disposal procedure, the form, the witnesses and who must be present | | Disposal document (#68): method, date, 2–6 witnesses with their role, authority reference; printed for signatures. Confirm the minimum of two witnesses and the methods allowed |
| R6 | Recalls: how EFDA announces them, and what the pharmacy must report back | | Recall block and trace report |
| R9 | Retention periods for prescriptions, controlled registers and dispensing records | | Archiving setting; the questions in [data-retention.md](data-retention.md) |
| R10 | Patient data: what may be collected, consent, and who may see it (Personal Data Protection Proclamation, 2024). Erasure requests and breach notification: [data-retention.md](data-retention.md), [incident-response.md](incident-response.md) | | Patient fields; permissions; retention decision; incident procedure |
| R11 | Price controls or maximum markups on any medicines? | | Max markup per category |
| R12 | Should selling a product without an EFDA registration number be **blocked** or only reported? | | Product rule |

## C. For the tax adviser

| Item | Question | Answer / source | Becomes |
|---|---|---|---|
| R7 | VAT 15%: which medicines are exempt or zero-rated? Turnover tax rates? Withholding tax on purchases: rate and threshold? Must the TIN be on every invoice? | | Tax categories and dated rates |
| R8 | Electronic invoicing (Directive No. 1142): how is software accredited, when must retail pharmacies join, and may a sale be completed offline and registered later? Are internal receipts acceptable for non-VAT pharmacies? | | ADR-0013 §3–4 |
| R9 | Retention periods for invoices and accounting records | | Archiving setting; [data-retention.md](data-retention.md) |
| R14 | Reports by the Ethiopian fiscal year (Hamle 1): which ones does the pharmacy need to file? | | Report periods |

## D. Sign-off

| Role | Name | Licence / registration | Signature | Date |
|---|---|---|---|---|
| Licensed pharmacist | | | | |
| Tax adviser | | | | |
| Owner (King2H) | | | | |
