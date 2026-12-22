# Ethiopian Pharmacy Management System (PMS)
## Phase 1: Requirements Analysis, SRS, Architecture, Data Model, API and Roadmap

| | |
|---|---|
| Document status | **Approved by the owner on 2026-12-03** with the recommendations in §12. |
| Version | 1.0 (2026-12-03) |
| Product scope | V1 = one pharmacy (one branch) on its own premises. The design is ready for multiple branches. |
| Decision owner | Repository owner (architecture, scope, approval) |

How to read this document:
- **§1–2:** what we are building, and the gaps and conflicts in the brief (with recommended answers).
- **§3:** regulation. What is verified, what is configurable, and what needs a professional to confirm.
- **§4–6:** the SRS: roles, permissions, workflows, functional and non-functional requirements.
- **§7–10:** architecture, database schema, ERD and API.
- **§11–12:** roadmap, and the **decisions I need from you** (§12) before Phase 2.

---

## 1. Product scope and assumptions

### 1.1 What V1 is
A commercial, on-premises system for **one community (retail) pharmacy** in Ethiopia. It runs on a small
server on the shop's local network. Counter PCs use it through a web browser. Daily work does not need
the internet.

### 1.2 Explicitly out of scope for V1 (designed for, not built)
| Item | Why deferred | What V1 does to stay ready |
|---|---|---|
| Multiple branches with synchronization | Brief: "designed into the foundation" | `branch_id` on all branch-owned data, UUIDv7 keys, an outbox of domain events, per-branch document numbers |
| Central reporting across branches | Depends on synchronization | Reports already query by branch |
| Direct telebirr / CBE Birr / M-Pesa API integration | Needs merchant agreements and internet | Mobile payments are recorded with their transaction reference |
| Fiscal device (sales register machine) integration | Depends on the device model and tax-authority approval (§3) | Receipt/invoice layer kept separate so a fiscal adapter can be added |
| Insurance / CBHI claims billing | Needs scheme-specific rules | Credit customers (institutions) supported. "Payer" kept separate from "patient" |
| Drug–drug interaction checking | Needs a licensed clinical database. A home-made one would be dangerous | Allergy/notes field shown at dispensing |
| Wholesale/importer functions | Different business | none |
| Full double-entry general ledger | Brief asks for P&L, not accounting | Every financial event is stored as a document, so a GL export/journal can be added (V1.x) |

### 1.3 Working assumptions (confirm or correct in §12)
- A1. Users are trained pharmacy staff. The pharmacy has 1–6 counter terminals and fewer than 30 users.
- A2. Catalogue size: up to ~15,000 products and ~50,000 active batches. Up to ~2,000 sale lines per day.
- A3. The pharmacy owner or IT provider can keep one always-on PC as the server, ideally with a UPS.
- A4. Prices are set by the pharmacy (with optional markup limits). There is no ingest of a regulated price list in V1.
- A5. Staff can read English for drug names. The UI is in Amharic and English, but **drug names stay as registered** (usually English/Latin).

---

## 2. Requirements analysis: gaps, conflicts and recommended resolutions

Each item has a recommendation. Items marked **⚑** need your decision (also listed in §12).

### 2.1 Inventory and batch model
| # | Gap / conflict | Recommendation |
|---|---|---|
| G1 | **Units of measure are not specified.** Medicines are bought in cartons/boxes and sold as boxes, strips or single tablets ("breaking bulk"). Batch-level accuracy is impossible without a clear unit model. | Every product has one **base unit** (the smallest unit that can be dispensed: tablet, capsule, bottle, tube, vial). All stock is held as an **integer number of base units**. Each product has **pack units** with a fixed factor (Strip = 10, Box = 100), each with its own barcode and selling price, and flags for whether it can be sold or purchased. No fractional stock. (Liquids sold by the bottle: the bottle is the base unit.) |
| G2 | **"Batch" is ambiguous.** The same manufacturer batch can arrive twice at different costs. | Two levels: **Batch** = manufacturer identity (product + batch number + expiry), used for recalls and traceability. **Lot** = a cost layer created by each receipt line (batch + branch + unit cost + receipt). FEFO picks across lots. A recall blocks a batch, which blocks all its lots. |
| G3 | **Expiry dates on packs are often month/year only** ("EXP 03/2027"). | Allow month/year entry. It is stored as the **last day of that month**. The original precision is recorded. |
| G4 | **"Blocked" stock needs somewhere to go.** Expired/recalled stock cannot just disappear (no deletion rule). | Stock **locations** per branch: *Dispensary*, *Store* (back store) and *Quarantine*. Expired, recalled, damaged and customer-returned stock moves to Quarantine through a recorded movement. It leaves only through **supplier return** or **disposal** (a disposal record with witnesses; see R9). |
| G5 | **FEFO vs real counters.** Sometimes the pharmacist must hand over a specific pack (the opened strip, the one in hand). | FEFO is the default and is applied automatically. A user with permission can **override** to a different *sellable* lot. A reason is required and the override is logged. Expired/recalled/quarantined lots can never be chosen. |
| G6 | **What is "near expiry"?** | Configurable thresholds (e.g. 180/90/30 days), set globally with optional overrides per category. Optional: block **sale** of stock with less than N days left (a configurable rule, default off). |
| G7 | **Expiry blocking: who decides that a batch has "expired"?** | A rule, not a job: a lot is unsellable when `expiry_date < business date`. This is enforced in the sale transaction itself, so a missed nightly job can never allow an expired sale. A nightly job only *moves* expired stock to Quarantine and raises alerts. |
| G8 | **Stock counts (stocktaking) are missing** from the brief but needed for "inventory accuracy". | Full and cycle counts by location/category. Counts are blind (the counter does not see the expected quantity). Variances are posted as adjustments after approval. |
| G9 | **Adjustments need control.** | Reason codes (damage, theft/loss, count variance, expiry write-off, found). Adjustments above a configurable value need approval by a second person. |
| G10 | **Supplier returns are missing.** | Supplier return document (from Quarantine or sellable stock) with credit note tracking against the supplier balance. |
| G11 | **Free goods / bonus quantities** are common in Ethiopian pharmaceutical purchasing. | Receipt lines carry *paid quantity* and *bonus quantity*. Lot unit cost = line total ÷ (paid + bonus). Configurable: whether bonus stock dilutes cost (default yes). |
| G12 | **Cost method for valuation and COGS** is not stated. | **Specific identification by lot.** Each sale line records the exact lots and unit costs consumed. This follows from batch tracking and gives exact COGS and profit. No averaging. |

### 2.2 Sales, POS and prescriptions
| # | Gap / conflict | Recommendation |
|---|---|---|
| G13 | **Rx-only and controlled items at a counter staffed by cashiers.** | Product classes: **OTC**, **Prescription-only (Rx)**, **Controlled** (narcotic/psychotropic, with a schedule). Rx and controlled lines **cannot be completed** without a linked prescription and a **pharmacist's verification**. Controlled items also need prescriber licence details and patient identification fields (exact fields per R4, to be validated). |
| G14 | **One step or two steps at the counter?** In some pharmacies one pharmacist sells and dispenses; in others a pharmacist prepares and a cashier takes payment. | ⚑ Both modes, chosen per branch: **(a) single step:** one user builds, verifies and takes payment; **(b) two steps:** the pharmacist creates and verifies a *dispensing order*, and the cashier collects payment. Stock is deducted when **payment is completed** in both modes. |
| G15 | **Customer returns of medicines.** Resale of returned medicines is generally unsafe. | Returns go to **Quarantine** by default. Only a pharmacist can return an item to sellable stock (sealed, in-date, a configurable rule). Refunds follow the original payment method or cash, with permission and a reason. A return links to the original sale and to the **original lots**. |
| G16 | **Cancellation.** "Never delete" vs. mistakes at the counter. | Before payment: a draft can be discarded (no stock or money involved; logged). After payment: **void** (same shift, permission, reason) or **return** (later). Both create reversal documents. Nothing is edited in place. |
| G17 | **Discounts are unbounded.** | Line and sale discounts with a **maximum % per role**. Above it, a supervisor approves with PIN at the till. Optional floor: selling below cost needs approval. |
| G18 | **Duplicate sales from double-clicks or network retries** are a real risk on cheap LANs. | Each sale submission carries an **idempotency key**. The server records it in the same transaction, so a retry returns the original result. |
| G19 | **Prescription refills / partial fills** (part of the prescribed quantity is not in stock or not affordable). | A prescription item tracks *prescribed* vs *dispensed to date*. Partial fills are allowed. Remaining quantity can be dispensed later (controlled drugs: per R4, default **no refills**). |
| G20 | **Patient identity**: many patients have no ID or phone. | Patient record is **optional for OTC**, **required for Rx** (name, sex, age or DOB minimum), **required with ID details for controlled drugs**. Walk-in patients do not have to be registered for OTC. |
| G21 | **Credit sales** (institutions, staff, regular customers) are common but not mentioned. | ⚑ V1: credit customers with a credit limit, receivables ageing and payments received. Individual patient credit is allowed only if enabled. |

### 2.3 Finance
| # | Gap / conflict | Recommendation |
|---|---|---|
| G22 | **"Daily cash closing" vs. several cashiers and drawers.** | **Shifts** per user per cash drawer: opening float, cash in/out, expected vs counted, recorded variance. The **business day close** aggregates all shifts and locks the day. Later corrections are made through dated adjustment documents, not edits. |
| G23 | **Mobile money and bank transfers.** | Payment methods are configurable data (Cash, Bank transfer, telebirr, CBE Birr, M-Pesa, Card, Credit…). Non-cash payments require a **transaction reference**. Duplicate references are flagged. |
| G24 | **Cash rounding.** Santim coins are rarely used. | Amounts are stored exactly (2 decimals). Cash rounding (e.g. to 0.50 or 1.00 ETB) is optional and recorded as a separate rounding line. |
| G25 | **Supplier credit and payments** (most suppliers sell on credit) and **withholding tax** on purchases. | Supplier invoices, payments, credit notes, an ageing report. Withholding is a configurable deduction on payment (rate and threshold as data; see R7). |
| G26 | **P&L scope**: operational, not statutory. | P&L = sales (net of returns and discounts) − COGS (by lot) − recorded expenses ± stock write-offs. It is labelled as a **management report**, not a statutory financial statement. |

### 2.4 Platform and operations
| # | Gap / conflict | Recommendation |
|---|---|---|
| G27 | **"Docker" vs "limited hardware".** Docker Desktop on low-end Windows PCs (WSL2/Hyper-V, 4 GB RAM) is slow and fragile. | ⚑ **Server:** one modest PC/mini-PC running **Ubuntu Server LTS + Docker Engine** (no desktop needed; 8 GB RAM recommended, 4 GB minimum, SSD required). **Counter PCs:** any OS with Chrome/Edge. A native Windows server installer is a possible later option, not V1. |
| G28 | **"Offline" is two different failures.** (a) No internet: the system works normally on the LAN, by design. (b) The server PC is down: no terminal can sell. | (a) Fully handled. (b) Mitigations: UPS, fast restart, tested restore (§7.9). A documented **paper fallback** and a **"late entry"** mode to record paper sales afterwards with their actual time (flagged and audited). A full offline-first client (local DB per terminal + conflict resolution) is **not recommended for V1**: it adds complexity and risks stock accuracy. |
| G29 | **Amharic on receipt printers.** Many cheap ESC/POS thermal printers have no Ge'ez font. | Receipts are rendered in the browser (HTML print, 58/80 mm), which handles Ge'ez. An optional **local print agent** sends receipts as **raster images** to ESC/POS printers for silent printing and opening the cash drawer. The supported printer list will be tested in Phase 3. |
| G30 | **Barcodes.** Many medicines in Ethiopia have no barcode, some have EAN-13, and some have GS1 DataMatrix (GTIN + batch + expiry). | Scanners act as keyboards (no driver). The system supports EAN/UPC/Code128 and **GS1 DataMatrix parsing** (fills in batch and expiry at receiving: faster and fewer errors). **Internal barcode generation and shelf/pack label printing** for unbarcoded items. |
| G31 | **Master data.** "No dummy data" vs. a pharmacy that starts with an empty catalogue. | No fabricated data is shipped. Provided instead: **CSV/Excel import** with validation and a dry-run report (products, suppliers, opening stock **with batch and expiry**), and a guided **opening-stock count**. Reference lists (dosage forms, routes, units) are seeded as editable configuration, not as products. |
| G32 | **Ethiopian time of day** (counted from 6 AM) may confuse staff. | Store UTC; display in Africa/Addis_Ababa (Gregorian 24-hour clock) by default. Optional display of Ethiopian local time on receipts later. |

---

## 3. Ethiopian regulation and compliance

> **Important.** I am not a legal source. Below, **"Basis"** says how sure we are. Before go-live, a licensed
> pharmacist familiar with EFDA inspection practice and a tax adviser must confirm every item marked
> **Validate**. The system is built so that these rules are **configuration, not code**, wherever possible.

### 3.1 Classification
- **Verified (high confidence):** facts about which authority and legal framework applies. Safe to design around.
- **Configurable:** business rules that vary by pharmacy or may change. Stored as settings/data.
- **Validate:** a specific legal requirement we believe exists, but whose exact content (fields, periods, rates) must be confirmed with EFDA/MoR or a professional.

### 3.2 Register of regulatory items
| ID | Topic | What we understand | Basis | How the system handles it |
|---|---|---|---|---|
| R1 | Regulator | The **Ethiopian Food and Drug Authority (EFDA)** regulates medicines and pharmacies. The framework is the Food and Medicine Administration Proclamation (No. 1112/2019) and its regulations/directives. Regional health bureaus are involved in licensing and inspection of retail outlets. | Verified (exact delegation of licensing per region: **Validate**) | Pharmacy licence number, licence type, expiry and responsible pharmacist stored in settings and shown on documents. Alert before licence expiry. |
| R2 | Outlet types | Retail outlet categories include pharmacy, drug store and rural drug vendor, with different permitted product scopes and staff qualification requirements. | **Validate** (current categories and scope) | Outlet type is a setting. Product classes allowed per outlet type are configurable. A sale of a product class outside the outlet's scope is blocked. |
| R3 | Prescription-only medicines | Prescription-only medicines must be dispensed against a valid prescription by qualified personnel. | Verified (principle). Validity period, required fields, retention: **Validate** | Rx flag per product. Prescription required. Pharmacist verification required. Prescription validity days is configurable. Prescription images can be attached. |
| R4 | Controlled medicines (narcotic & psychotropic) | Ethiopia is party to the UN 1961 and 1971 conventions. Controlled medicines need a special prescription form, a register of receipts and issues, and periodic reporting. | Verified (existence). Forms, register fields, reporting frequency, refill rules: **Validate** | `controlled` class + schedule. Mandatory prescriber licence no., patient ID, special prescription serial no. A **controlled drug register** report generated from the stock ledger (running balance per product/batch). Stricter permissions. No refills by default. Counts with mandatory zero-variance sign-off. |
| R5 | Expired/damaged medicine disposal | Expired or damaged medicines must be quarantined and disposed of under authority supervision/approved procedures, with records. | Verified (principle). Procedure and form: **Validate** | Quarantine location. Disposal document with witnesses, method, authority reference, attachments. Stock leaves only through this document. |
| R6 | Recalls | EFDA can issue product/batch recalls. | Verified (principle) | Batch block with reason "Recall", reference and date. Immediate sale blocking. **Trace report**: who received which recalled batch (patients for Rx sales, customers, dates). |
| R7 | Tax | Businesses are either VAT-registered (standard rate 15%), turnover-tax payers, or on presumptive (category C) tax. Possible VAT exemptions or special treatment for some medicines. Withholding tax on purchases above thresholds. TIN on invoices. | VAT 15% standard: Verified. Medicine exemptions, current withholding rates/thresholds, turnover tax rates: **Validate** | Follows ADR-0010 of the Bookstore ERP: **tax is configurable, default 0%**. Rates as dated data. **Tax category per product** (standard / exempt / zero) so exempt medicines are possible. Each document stores the rate and amount applied. |
| R8 | Sales register machines / e-invoicing | VAT-registered businesses are required to issue receipts through tax-authority-approved sales register machines (fiscal devices), and the Ministry of Revenues is moving toward electronic invoicing. A software-printed receipt may **not** be a valid tax receipt on its own. | Existence: Verified. Exact obligations for this client and approved devices/integration: **Validate (high impact)** | ⚑ V1 issues an **internal receipt**, clearly labelled when fiscal mode is not active. The receipt layer is an adapter, so a fiscal printer/e-invoice integration can be added in V1.x without changing sales logic. If the pilot client is VAT-registered, this must be resolved **before go-live**. |
| R9 | Record retention | Retention periods apply to prescriptions, controlled registers, invoices and accounting records. | **Validate** (periods) | Nothing is ever deleted (brief). Archiving is a setting. Retention is satisfied by default. |
| R10 | Personal data | Ethiopia has a Personal Data Protection Proclamation (2024). Health data is sensitive. | Existence: Verified (to our knowledge). Obligations: **Validate** | Collect the minimum patient data. Access to patient data by permission. Patient views are audited. Patient data export/correction is supported. Backups are encrypted when they leave the premises. |
| R11 | Pricing | Retail markup caps or price controls may apply to some medicines. | **Validate** | Optional maximum markup % per category with warnings/blocks. Price history is stored. |
| R12 | Product registration | Medicines sold must be EFDA-registered. | Verified (principle) | Optional EFDA registration no. per product. Report of products without a registration number. (Not enforced as a block in V1 unless you decide so.) |
| R13 | Cold chain | Some products need refrigeration. | Verified (good practice) | Storage condition per product. Cold-chain items flagged at receiving and dispensing. A temperature log is a candidate for V1.x. |
| R14 | Calendar | The Ethiopian calendar is used in daily life and in government documents. The Ethiopian fiscal year runs from Hamle 1 (≈ 8 July). | Verified | Dates are entered and displayed in either calendar (§7.7). Reports can use the **Ethiopian fiscal year**. Expiry dates are entered in **Gregorian** (as printed on packs), with the Ethiopian date shown beside them. |

### 3.3 Deliverable for validation
Before Phase 4, we produce a **"Compliance validation checklist"** listing R2–R12 with the exact configuration
chosen. A licensed pharmacist and a tax adviser sign it off for the pilot pharmacy.

---

## 4. Users, roles and permissions

### 4.1 Roles
Roles are **bundles of permissions** (data, editable by an Administrator). Users can have more than one role.
The defaults below are seeded:

| Role | Purpose |
|---|---|
| **Owner / Manager** | Sees everything, approves high-value actions, reports and finance. Usually not at the counter. |
| **Administrator** | Users, roles, settings, backups. Not given operational permissions by default (separation of duties). |
| **Pharmacist** | Dispensing, prescription verification, controlled drugs, returns to stock, overrides, quarantine decisions. |
| **Druggist / Pharmacy technician** | Like Pharmacist but **without** controlled drugs or final Rx verification (configurable per R2). |
| **Cashier** | Payments, OTC sales (configurable), shift open/close. No stock changes, no price changes. |
| **Inventory manager** | Products, purchasing, receiving, transfers, counts, adjustments (within limits), supplier returns. |
| **Auditor** (read-only) | Reports and audit logs only. For an accountant or external inspector. |

### 4.2 Permission matrix (default)
✔ = allowed, A = allowed up to a limit, above it needs approval, — = not allowed

| Permission | Owner | Admin | Pharm. | Tech. | Cashier | Inv. mgr | Auditor |
|---|---|---|---|---|---|---|---|
| Sell OTC | ✔ | — | ✔ | ✔ | ✔ | — | — |
| Dispense Rx / verify prescription | ✔* | — | ✔ | — | — | — | — |
| Dispense controlled medicine | ✔* | — | ✔ | — | — | — | — |
| Override FEFO lot | ✔ | — | ✔ | — | — | — | — |
| Give discount | ✔ | — | A | A | A | — | — |
| Void sale (same shift) | ✔ | — | ✔ | — | A | — | — |
| Customer return / refund | ✔ | — | ✔ | — | — | — | — |
| Open/close own shift | ✔ | — | ✔ | ✔ | ✔ | — | — |
| Close business day | ✔ | — | — | — | — | — | — |
| Manage products & prices | ✔ | — | — | — | — | ✔ (no price) | — |
| Change selling prices | ✔ | — | — | — | — | — | — |
| Purchase orders / receiving | ✔ | — | ✔ | — | — | ✔ | — |
| Stock adjustment | ✔ | — | A | — | — | A | — |
| Approve adjustment / count | ✔ | — | — | — | — | — | — |
| Block / unblock batch, quarantine decisions | ✔ | — | ✔ | — | — | — | — |
| Disposal record | ✔ | — | ✔ | — | — | ✔ | — |
| Supplier payments, expenses | ✔ | — | — | — | — | — | — |
| View costs & profit | ✔ | — | — | — | — | ✔ | ✔ |
| View patient data | ✔ | — | ✔ | ✔ | — | — | ✔ |
| Register and correct patients | ✔ | — | ✔ | ✔ | — | — | — |
| Enter, correct and cancel prescriptions | ✔ | — | ✔ | ✔ | — | — | — |
| Users, roles, settings, backups | ✔ | ✔ | — | — | — | — | — |
| Reports | ✔ | — | some | some | own shift | stock | ✔ |
| Audit log | ✔ | ✔ | — | — | — | — | ✔ |

\* Only if the owner is also registered as a pharmacist on their user profile. Clinical permissions check the **user's professional qualification**, not just the role.

### 4.3 Accountability rules
- One person, one account. No shared logins. Counter staff can switch users quickly with a **PIN** (rate-limited, locks out). The screen locks after a configurable idle time.
- Approvals at the till use the **approver's own** PIN/password. Both users are recorded.
- No user can approve their own request (count, adjustment, discount).

---

## 5. Operational workflows

### 5.1 Receiving goods (purchase → stock)
```
Purchase order (optional) ──► Goods receipt (draft)
   scan / enter product → batch no. (or scan GS1 DataMatrix) → mfg date → expiry date
   → paid qty + bonus qty (in a pack unit) → unit cost → location (Store/Dispensary)
   checks: expiry already passed → block; expiry < threshold → warning, needs confirmation;
           cost differs from last cost by > X% → warning; selling price < new cost → warning
──► Post receipt (one transaction): creates/links Batch, creates Lot per line,
     stock movements (+), supplier invoice/payable, price-review suggestions, audit event
```

### 5.2 Counter sale (OTC), target: under 15 seconds for 1–3 items
```
Scan / search (brand, generic, barcode) → pick unit (box/strip/tablet) → qty
  → system allocates lots by FEFO (sellable location, not expired, not blocked)
  → shows: price, stock left, nearest expiry, Rx/controlled badge
→ Pay: cash (change shown) / mobile (reference) / split / credit customer
→ Complete (one transaction, idempotent): sale, lines, lot allocations,
   stock movements (−), payments, shift totals, document number, audit
→ Print receipt (or skip)
```
Keyboard-first: F-keys for search, quantity and pay. The whole flow works without a mouse.

### 5.3 Prescription dispensing (Rx / controlled)
```
Find/create patient → enter prescription (prescriber, facility, date, items, serial no. for controlled,
  attach photo) → map each item to a product (generic → available brands with stock & price)
→ Pharmacist verification (identity of verifier recorded; counselling note optional)
→ single-step: pay & complete | two-step: dispensing order → cashier collects payment → complete
→ Prescription item: dispensed qty updated; partial fill leaves balance
→ Controlled register updated automatically from the ledger
```

### 5.4 Expiry management (daily)
```
Nightly (and at startup if missed): move expired lots → Quarantine (movement + alert)
Dashboard: near-expiry lists by threshold, value at risk, suggested actions
  (return to supplier, transfer, promote) → disposal or supplier return documents
At sale time: the expiry check is enforced in the transaction regardless of the job.
```

### 5.5 Recall
```
Enter recall (product + batch no(s) + reference) → all lots blocked immediately
→ stock moved to Quarantine → trace report (sales of that batch, patients/customers)
→ supplier return or disposal
```

### 5.6 Shift and day closing
```
Open shift (drawer, opening float) → sales/refunds/pay-ins/pay-outs accumulate
→ Close shift: blind cash count by denomination → expected vs counted → variance + note
→ Business day close (manager): all shifts closed, summary by payment method,
   mobile/bank references list, day locked (later items go to the next day or a dated correction)
```

### 5.7 Stock count
```
Create count (scope) → freeze nothing (counting while selling is allowed; movements during the count are reconciled)
→ count by lot (scan) → review variances (value) → approve → adjustment posted
```

### 5.8 Customer return
```
Find original sale (receipt no. / scan receipt barcode) → choose lines & qty (≤ sold − already returned)
→ reason → disposition (Quarantine default; pharmacist may restock) → refund method → reversal posted
```

---

## 6. Software Requirements Specification (SRS)

Requirement IDs follow `FR-<module>-<n>`. **M** = must (V1), **S** = should (V1 if time allows), **L** = later.

### 6.1 Functional requirements

**PRD: Medicine & product management**
- FR-PRD-1 (M) Generic (INN) master; products (brands) link to a generic. Search by brand, generic, barcode or internal code.
- FR-PRD-2 (M) Attributes: dosage form, strength (value + unit, combination products as text), route, category, therapeutic class, manufacturer, country of origin, product class (OTC/Rx/Controlled + schedule), storage condition, tax category, EFDA registration no. (optional), active flag.
- FR-PRD-3 (M) Base unit and pack units (factor, barcode(s), sellable/purchasable, selling price).
- FR-PRD-4 (M) Multiple barcodes per unit. Internal barcode generation. Label printing.
- FR-PRD-5 (M) Selling price history with effective date. Price per unit. Optional per-category maximum markup (R11).
- FR-PRD-6 (M) Minimum stock and reorder level per branch.
- FR-PRD-7 (M) Import from CSV/Excel with validation and a dry-run report.
- FR-PRD-8 (M) Products are deactivated, never deleted once they have transactions.

**INV: Inventory**
- FR-INV-1 (M) Stock per branch, location and lot, in base units. Displayed in packs + loose units ("3 boxes + 4 strips + 2 tabs").
- FR-INV-2 (M) Append-only stock ledger. Every change references a source document.
- FR-INV-3 (M) Internal transfers between locations (Store ↔ Dispensary ↔ Quarantine).
- FR-INV-4 (M) Adjustments with reason codes and approval thresholds.
- FR-INV-5 (M) Stock counts (full/cycle, blind) with variance approval.
- FR-INV-6 (M) Low-stock / reorder alerts and a reorder suggestion list (from sales velocity and reorder levels).
- FR-INV-7 (M) Valuation at cost by lot, as of any date (reconstructed from the ledger).
- FR-INV-8 (L) Transfers between branches (two-step: sent → received, in transit).

**BAT: Batch & expiry**
- FR-BAT-1 (M) Batch no. and expiry required for every stock entry. Manufacturing date optional (configurable required).
- FR-BAT-2 (M) FEFO allocation by default. Override per G5.
- FR-BAT-3 (M) Expired, recalled, blocked or quarantined stock can never be sold (enforced in the database transaction).
- FR-BAT-4 (M) Near-expiry thresholds and alerts. Expiry calendar report.
- FR-BAT-5 (M) Batch block/unblock (reason, reference, user). Recall trace report.
- FR-BAT-6 (M) Disposal documents. Supplier returns from Quarantine.
- FR-BAT-7 (S) GS1 DataMatrix parsing at receiving and at the counter.

**POS: Point of sale**
- FR-POS-1 (M) Barcode and fast search (≤ 200 ms for 15k products). Keyboard-first.
- FR-POS-2 (M) Sell in any sellable unit. FEFO allocation shown. Partial lot consumption.
- FR-POS-3 (M) Split payments across configurable methods. References required for non-cash payments.
- FR-POS-4 (M) Discounts with role limits and approval.
- FR-POS-5 (M) Hold/recall sale (park). Drafts do not reserve stock (S: optional soft reservation).
- FR-POS-6 (M) Idempotent completion.
- FR-POS-7 (M) Receipt printing (58/80 mm), Amharic/English, reprint marked as "COPY".
- FR-POS-8 (M) Void (same shift) and returns as reversal documents.
- FR-POS-9 (M) Credit sale to a registered credit customer within the credit limit.
- FR-POS-10 (S) Optional local print agent: silent printing and cash drawer kick.
- FR-POS-11 (L) Fiscal device / e-invoice adapter (R8).

**PUR: Purchasing & suppliers**
- FR-PUR-1 (M) Suppliers (name, TIN, licence no., contacts, payment terms).
- FR-PUR-2 (M) Purchase orders (draft → sent → partially received → closed/cancelled). Print/PDF.
- FR-PUR-3 (M) Goods receipts with or without a PO. Bonus quantities. Supplier invoice no.
- FR-PUR-4 (M) Supplier payables: invoices, payments (with withholding option), credit notes, ageing.
- FR-PUR-5 (M) Supplier returns.
- FR-PUR-6 (M) Purchase history per product/supplier. Last cost, cost trends.

**RX: Prescriptions & patients**
- FR-RX-1 (M) Patients (minimum fields per G20; allergies/notes; phone optional).
- FR-RX-2 (M) Prescribers (name, licence no., facility) and facilities.
- FR-RX-3 (M) Prescriptions with items, partial fills, validity, image attachment.
- FR-RX-4 (M) Pharmacist verification recorded per dispensing.
- FR-RX-5 (M) Dispensing history per patient. Controlled drug register.
- FR-RX-6 (S) Dispensing label printing (patient name, directions in Amharic/English).

**FIN: Finance**
- FR-FIN-1 (M) Payment methods as data.
- FR-FIN-2 (M) Shifts, cash pay-in/pay-out, shift close with variance, day close and lock.
- FR-FIN-3 (M) Expenses with categories, payment method, attachment.
- FR-FIN-4 (M) Customer receivables and payments received.
- FR-FIN-5 (M) Tax configuration per R7. Tax snapshot on every document.
- FR-FIN-6 (M) Management P&L (G26).
- FR-FIN-7 (L) General ledger journal / export to accounting software.

**RPT: Reports** (all filterable by date range in either calendar, export CSV/Excel/PDF)
- FR-RPT-1 (M) Sales: by day/shift/user/product/category/payment method. Returns and discounts.
- FR-RPT-2 (M) Inventory: stock on hand, valuation, movement history per product/lot, slow-moving/dead stock.
- FR-RPT-3 (M) Expiry: expired, near-expiry by threshold, value at risk. Disposal history.
- FR-RPT-4 (M) Batch trace (forward: batch → sales/patients; backward: sale → batch → receipt → supplier).
- FR-RPT-5 (M) Purchasing: by supplier/product, payables ageing.
- FR-RPT-6 (M) Profitability: gross margin by product/category/period (lot costs).
- FR-RPT-7 (M) Controlled drug register; prescription register.
- FR-RPT-8 (M) Operations: shift variances, voids/returns/overrides/discounts by user (exception report).
- FR-RPT-9 (M) Dashboard: today's sales, low stock, near-expiry, pending approvals.

**USR / AUD: Users, access, audit & security**
- FR-USR-1 (M) Users, roles, permissions, professional qualification and licence no. per user.
- FR-USR-2 (M) Password + PIN for quick switching. Lockout. Idle lock. Forced password change.
- FR-AUD-1 (M) Audit trail of every business document and every security event (login, failed login, permission change, settings change, patient record view).
- FR-AUD-2 (M) Audit records are append-only and **tamper-evident** (hash chain), verified by a check command.
- FR-AUD-3 (M) Automated encrypted backups, restore tool, backup status on the dashboard (§7.9).

**LOC: Localization**
- FR-LOC-1 (M) Amharic and English UI, switchable per user. All user-facing strings in translation files.
- FR-LOC-2 (M) Ethiopian/Gregorian date display and entry, preference per user. Ethiopian fiscal year in reports.
- FR-LOC-3 (M) ETB formatting (`ETB 1,234.50` / `1,234.50 ብር`). Currency code stored (ready for other currencies, not used).

### 6.2 Non-functional requirements
| ID | Requirement |
|---|---|
| NFR-1 Performance | Product search p95 ≤ 200 ms. Sale completion p95 ≤ 500 ms. With 6 terminals on the reference server (4-core, 8 GB, SSD). |
| NFR-2 Capacity | 15k products, 50k lots, 5 years of transactions (≈ 4M stock movements) without archiving. |
| NFR-3 Integrity | No negative stock (enforced by DB constraint). Every stock/financial change is atomic with its document. Concurrent sales of the last unit: exactly one succeeds. |
| NFR-4 Availability | Survives power loss without corruption (PostgreSQL defaults, `fsync` on). Automatic service restart. |
| NFR-5 Recovery | RPO ≤ 15 min with WAL archiving to a second disk (S), ≤ 24 h guaranteed (nightly dump). RTO ≤ 1 h with the documented restore. |
| NFR-6 Security | Argon2id passwords. HTTP-only session cookies. CSRF protection. HTTPS on the LAN (local CA). Least-privilege DB user. OWASP ASVS L2 as the checklist. |
| NFR-7 Usability | POS fully usable by keyboard. Works at 1366×768. Touch-friendly targets ≥ 40 px. |
| NFR-8 Browser | Current Chrome/Edge/Firefox. No installation on counter PCs. |
| NFR-9 Maintainability | TypeScript strict. Layered modules (§7.3). ≥ 90% coverage of domain rules (FEFO, pricing, tax, calendar, money). |
| NFR-10 Upgrades | Versioned releases. Database migrations forward-only, run on upgrade after an automatic backup. |
| NFR-11 Observability | Structured logs (rotated), health endpoint, an admin "system status" page (disk, backups, DB size, version). |

---

## 7. System architecture

### 7.1 Decision summary
| Decision | Choice | Reason |
|---|---|---|
| Shape | **Modular monolith** (one API process, one DB) | Small team, one site, simple operations. Module boundaries are kept so parts could be split later. Same as ADR-0001 of the Bookstore ERP. |
| Data access | **Kysely** (typed SQL) + `node-pg-migrate` | Exact SQL control for stock locking and reports, with types. Same as the Bookstore ERP. |
| Contracts | **zod schemas in a shared package**. OpenAPI generated from them. | One definition for API validation, web forms and docs. |
| Clients | Browser SPA served from the server on the LAN | Nothing to install on counter PCs. Updates happen in one place. |
| Connectivity | **LAN-first**. The internet is optional (backups off-site, updates, future sync). | Brief §5. |
| Multi-branch readiness | Branch scope on data, UUIDv7 IDs, per-branch numbering, an **outbox** of domain events | Sync later without redesign. |
| Tenancy | **Single tenant** (one organization per installation). No row-level tenancy. | A pharmacy chain is one organization with many branches. Multi-tenancy (SaaS) is not a stated goal. Adding it now is overengineering. |

### 7.2 Deployment view (V1)
```
                 Pharmacy LAN (switch / Wi-Fi)                         Internet (optional)
 ┌───────────────┐  ┌───────────────┐  ┌──────────────┐                ┌───────────────────┐
 │ Counter PC 1  │  │ Counter PC 2  │  │ Office PC    │                │ Off-site backup   │
 │ Chrome/Edge   │  │ Chrome/Edge   │  │ Chrome/Edge  │                │ (S3-compatible /  │
 │ USB scanner   │  │ USB scanner   │  │              │                │  remote disk)     │
 │ USB printer + │  │ printer       │  │              │                └─────────▲─────────┘
 │ print agent(S)│  │               │  │              │                          │ encrypted
 └──────┬────────┘  └──────┬────────┘  └──────┬───────┘                          │
        └─────────HTTPS────┴──────────────────┘                                  │
                           │                                                     │
 ┌─────────────────────────▼───────────────────────────────────────────────────┐ │
 │ Server PC: Ubuntu Server LTS + Docker Engine (UPS-protected)                 │ │
 │  ┌──────────────┐  ┌───────────────────────────┐  ┌──────────────────────┐  │ │
 │  │ Caddy        │─►│ api (Node 24, Express 5)   │─►│ PostgreSQL 18        │  │ │
 │  │ TLS (local   │  │ + web static files         │  │ data on SSD volume   │  │ │
 │  │ CA), static  │  │ + scheduler (expiry, alerts│  └──────────┬───────────┘  │ │
 │  └──────────────┘  │   backup trigger)          │             │ WAL / dumps  │ │
 │                    └───────────────────────────┘  ┌──────────▼───────────┐  │ │
 │                                                    │ backup (2nd disk/USB)│──┼─┘
 │                                                    └──────────────────────┘  │
 └──────────────────────────────────────────────────────────────────────────────┘
```

### 7.3 Code structure (layers, as in the Bookstore ERP v2 rules)
```
apps/api/src/modules/<module>/
  <module>.routes.ts       URL + middleware + controller
  <module>.controller.ts   request → validated DTO → service → response
  <module>.service.ts      one function per use case; owns the transaction (withTransaction)
  <module>.policy.ts       pure domain rules (FEFO, pricing, state machines) – unit-tested
  <module>.repository.ts   the only SQL; takes a Queryable (tx or db) as first arg
packages/shared/src/       zod contracts, Money, Quantity, EthiopianDate, error codes
apps/web/src/features/<module>/{api,queries,components}
```
Modules: `auth`, `users`, `settings`, `catalog`, `suppliers`, `purchasing`, `inventory`, `batches`, `pos`,
`prescriptions`, `patients`, `finance`, `reports`, `audit`, `backup`, `sync` (later; the outbox is deferred until its first consumer, ADR-0003 amendment).

Module dependency rule: `pos` calls `inventory`'s **service-level interface** (`allocateAndIssue`), never its tables.
Only `inventory` writes stock tables.

### 7.4 Inventory integrity design (the core of the product)
1. **Ledger + balance.** `stock_movement` is the append-only source of truth. `stock_balance` (per lot × location) is a
   running total updated **in the same transaction**. A nightly check re-derives balances from the ledger and reports any
   difference (it should always be zero).
2. **Constraint:** `CHECK (qty_on_hand >= 0)` on `stock_balance`. Negative stock is impossible, even if there is a bug.
3. **Concurrency:** allocation runs `SELECT … FROM stock_balance … ORDER BY expiry_date, received_at FOR UPDATE`
   inside the sale transaction. Two terminals selling the last strip: one waits, then sees zero and gets
   `INSUFFICIENT_STOCK`. A concurrency test is part of the suite.
4. **Sellability is checked in SQL at allocation time:** lot not blocked, batch not recalled, location type = sellable,
   `expiry_date >= business_date`. It does not depend on any background job (G7).
5. **FEFO is a pure function** (`allocate(lots, qty, rules) → allocations | shortfall`) with exhaustive unit tests. The SQL
   provides candidate lots, and the policy decides.
6. **Immutability:** documents go *draft → posted*. Posted documents and ledger rows are never updated or deleted.
   This is enforced by DB triggers **and** by the API's DB role having no `UPDATE/DELETE` on ledger tables.
   Corrections are new documents that reference the original.

### 7.5 Money, quantities and numbering
- `Money`: `numeric(14,2)` in the DB. Decimal arithmetic in code (shared `Money` type, no floats). Unit costs `numeric(14,4)`.
- Quantities: `integer` base units. Conversion to packs only in presentation and input.
- Document numbers: **gapless, per branch, per document type, per year** (e.g. `B01-SAL-2026-000123`) from a counter row
  locked in the same transaction. A void keeps its number (status changes through a reversal document).
- Primary keys: `uuid` default `uuidv7()` (native in PostgreSQL 18). They sort by time and are globally unique for sync.

### 7.6 Security architecture
- Server-side sessions (table `session`), HTTP-only `SameSite=Strict` cookie, CSRF token, idle timeout, absolute timeout.
- Argon2id for passwords and PINs. Lockout and rate limiting per user and per IP.
- Authorization middleware checks **permissions** (never role names) + qualification for clinical actions.
- The API connects as `pms_app` (no DDL, no UPDATE/DELETE on ledger/audit). Migrations run as `pms_owner`.
- HTTPS on the LAN with a local CA, installed on counter PCs by the setup guide (needed for secure cookies and clipboard/camera APIs).
- Audit: `audit_event` with `prev_hash` → `hash = sha256(prev_hash || canonical_json(event))`. `npm run audit:verify` checks the chain.
- Input validation at the edge (zod). Parameterized SQL only. Output encoding by React. Security headers by Caddy/helmet.

### 7.7 Localization
- `i18next` with `am` and `en` namespaces per feature. Ge'ez font bundled (Noto Sans Ethiopic) so it works offline.
- **Ethiopian calendar:** a pure, tested conversion module (`EthiopianDate`) in `packages/shared` (JDN-based algorithm:
  13 months, Pagume 5/6 days, leap year when `(EC year + 1) mod 4 = 0`). Validated against a reference table of known dates.
  The DB stores `date`/`timestamptz` (Gregorian/UTC). Conversion happens only in the UI and in reports.
  Date pickers offer both calendars. The **business date** is per branch in `Africa/Addis_Ababa`.
- Number and currency formatting via `Intl` with ETB.

### 7.8 Background work
An in-process scheduler (one API instance in V1, guarded by a PostgreSQL advisory lock so it is safe if scaled):
expiry quarantine run, alert generation, ledger/balance consistency check, audit chain check, backup trigger,
licence-expiry reminders. Each job is idempotent, catches up after downtime, and records its last successful run.

### 7.9 Backup and recovery
| Layer | What | When | Where |
|---|---|---|---|
| L1 | `pg_dump` (custom format), compressed, encrypted (age/GPG) | Nightly + before every upgrade + on demand | Second internal disk or USB drive |
| L2 (S) | Continuous WAL archiving (point-in-time recovery) | Continuous | Second disk |
| L3 | Copy of L1 off-site | Nightly when the internet is available, retried | S3-compatible storage / remote server (optional) |
| Rotation | 14 daily, 8 weekly, 12 monthly (configurable) | | |
| Verification | Automatic test restore into a scratch DB weekly + row-count/ledger checks | Weekly | Result on the dashboard |
| Restore | One documented command / admin page (with confirmation) | | Tested in Phase 3 and in the pilot |

The dashboard shows a **red banner** if the last successful backup is older than 26 hours.

### 7.10 Multi-branch readiness (designed, not built)
- `branch_id` on every branch-owned table. Branch scope always comes from the authenticated user's context, never from the client.
- Global master data (products, generics, suppliers, users) vs branch data (stock, prices if differentiated, sales, shifts).
- An `outbox_event` row is written in each business transaction. *Deferred until its first consumer (ADR-0003 amendment, 2026-12-22).*
- A future sync service: hub (HQ) and spoke (branch) servers. Branches stay autonomous offline. Master data flows HQ → branch.
  Transactions flow branch → HQ. There are no shared mutable rows across branches. Conflicts are avoided by ownership rules rather than merged.

### 7.11 Testing strategy
- **Unit:** domain policies (FEFO, unit conversion, pricing/discount/tax, Money, EthiopianDate, state machines).
- **Integration:** API + real PostgreSQL (test DB), every use case, including concurrency and permission-denial tests.
- **Database integrity:** constraint tests (no negative stock, immutability triggers), ledger ↔ balance reconciliation.
- **E2E:** Playwright journeys: receive → sell (FEFO) → return → close shift; Rx dispensing; recall; expiry block.
- **Performance:** k6 or autocannon scripts against a seeded large dataset (the seed is test-only, never shipped).
- **Security:** dependency audit in CI, authz test matrix generated from the permission table, ZAP baseline scan.
- **CI:** lint, typecheck, unit, integration, E2E on production images, OpenAPI freshness, migration up from empty.

---

## 8. Database schema (PostgreSQL 18)

Conventions: `id uuid PK default uuidv7()`. `created_at/created_by` on all tables. Posted documents have
`status`, `posted_at`, `posted_by`. Money `numeric(14,2)`. Unit cost `numeric(14,4)`. Quantities `integer` (base units).
Soft states via status/active flags (no deletes on business data).

### 8.1 Organization, settings, security
| Table | Key columns |
|---|---|
| `organization` | name_en, name_am, tin, licence_no, licence_type, licence_expiry, address |
| `branch` | code (e.g. B01), name_en/am, address, phone, timezone, is_active |
| `location` | branch_id, name, type (`sellable` \| `store` \| `quarantine`), is_default |
| `setting` | key, scope (`org`\|`branch`), branch_id null, value jsonb (validated by a zod schema per key), updated_by |
| `tax_rate` | name, percent numeric(5,2), category (`standard`\|`exempt`\|`zero`), effective_from, price_inclusive |
| `payment_method` | code, name_en/am, kind (`cash`\|`mobile`\|`bank`\|`card`\|`credit`), requires_reference, is_active |
| `document_sequence` | branch_id, doc_type, year, next_value (row-locked) |
| `app_user` | username, full_name, password_hash, pin_hash, language, calendar_pref, qualification (`pharmacist`\|`druggist`\|`none`), professional_licence_no, is_active |
| `role`, `permission`, `role_permission`, `user_role` | permission codes such as `pos.sell`, `rx.verify`, `inventory.adjust.approve` |
| `user_branch` | user_id, branch_id (which branches a user may work in) |
| `session` | user_id, token_hash, branch_id, created_at, last_seen_at, expires_at, ip, user_agent |
| `approval` | type, requested_by, approved_by, reason, subject_type, subject_id, limit_exceeded |

### 8.2 Catalogue
| Table | Key columns |
|---|---|
| `generic` | inn_name, atc_code (optional), notes |
| `category`, `therapeutic_class`, `dosage_form`, `route`, `manufacturer` | reference data (editable) |
| `product` | generic_id, brand_name, strength_text, dosage_form_id, route_id, category_id, manufacturer_id, product_class (`otc`\|`rx`\|`controlled`), controlled_schedule, storage (`room`\|`cool`\|`cold_chain`), efda_reg_no (tax category dated in `product_tax_category`; regime and rates in `tax_regime`, `tax_rate`, #129), base_unit_name, is_active |
| `product_unit` | product_id, name (Box/Strip/Tablet), factor int ≥ 1 (base = 1), is_sellable, is_purchasable, unique(product_id, factor) |
| `product_barcode` | product_unit_id, barcode (unique), source (`manufacturer`\|`internal`) |
| `product_price` | product_unit_id, branch_id null (= all), price, effective_from, set_by (history, never overwritten) |
| `product_branch` | product_id, branch_id, min_stock, reorder_level, reorder_qty |

### 8.3 Suppliers & purchasing
| Table | Key columns |
|---|---|
| `supplier` | name, tin, licence_no, phone, address, payment_terms_days, is_active |
| `purchase_order` / `purchase_order_line` | number, branch_id, supplier_id, status, expected_date / product_unit_id, qty, est_unit_cost |
| `goods_receipt` | number, branch_id, supplier_id, purchase_order_id null, supplier_invoice_no, invoice_date, status, total |
| `goods_receipt_line` | receipt_id, product_unit_id, batch_no, mfg_date, expiry_date, expiry_precision (`day`\|`month`), paid_qty, bonus_qty, unit_cost, line_total, location_id, lot_id (after posting) |
| `supplier_invoice` | supplier_id, receipt_id, number, date, due_date, amount, tax_amount |
| `supplier_payment` / `supplier_payment_allocation` | amount, method, reference, withholding_amount / invoice_id, amount |
| `supplier_return` / `_line` | supplier_id, reason, credit_note_no / lot_id, qty, unit_cost |

### 8.4 Inventory, batches & lots
| Table | Key columns |
|---|---|
| `batch` | product_id, batch_no, expiry_date, mfg_date, **unique(product_id, batch_no, expiry_date)**, status (`ok`\|`recalled`\|`blocked`) |
| `lot` | batch_id, branch_id, receipt_line_id null, unit_cost numeric(14,4), received_at, source (`receipt`\|`opening`\|`found`\|`return`) |
| `stock_balance` | lot_id, location_id, qty_on_hand int **CHECK ≥ 0**, PK(lot_id, location_id). Index on (location_id) with expiry via join |
| `stock_movement` | branch_id, lot_id, location_id, qty_delta int (≠ 0), movement_type (`receipt`\|`sale`\|`sale_return`\|`transfer_out`\|`transfer_in`\|`adjustment`\|`count`\|`supplier_return`\|`disposal`\|`opening`\|`void`), unit_cost, doc_type, doc_id, doc_line_id, business_date, created_by, created_at. **Append-only.** |
| `batch_block` | batch_id, action (`block`\|`unblock`\|`recall`), reason, reference, created_by |
| `stock_transfer` / `_line` | from_location_id, to_location_id (later: to_branch_id), status / lot_id, qty |
| `stock_adjustment` / `_line` | reason_code, approval_id, status / lot_id, location_id, qty_delta, value |
| `stock_count` / `_line` | scope, status / lot_id, location_id, expected_qty (hidden in UI), counted_qty |
| `disposal` / `_line` | method, witnesses jsonb, authority_reference, attachments / lot_id, qty |

### 8.5 Sales, POS & payments
| Table | Key columns |
|---|---|
| `cash_drawer` | branch_id, name |
| `shift` | branch_id, drawer_id, user_id, opened_at, opening_float, closed_at, counted_cash, expected_cash, variance, denominations jsonb, status |
| `business_day` | branch_id, date, status (`open`\|`closed`), closed_by, totals jsonb |
| `cash_movement` | shift_id, type (`pay_in`\|`pay_out`), amount, reason |
| `customer` | name, tin, phone, is_credit, credit_limit, is_active (credit/institutional buyers) |
| `sale` | number, branch_id, shift_id, business_date, customer_id null, patient_id null, prescription_id null, status (`completed`\|`voided`), subtotal, discount_total, tax_total, rounding, total, idempotency_key **unique**, verified_by null |
| `sale_line` | sale_id, product_unit_id, qty (in that unit), base_qty, unit_price, discount, tax_rate_id, tax_amount, line_total, prescription_item_id null, fefo_override_reason null |
| `sale_line_lot` | sale_line_id, lot_id, location_id, base_qty, unit_cost (**COGS and traceability**) |
| `sale_payment` | sale_id, payment_method_id, amount, reference, tendered, change |
| `sale_void` | sale_id, reason, approved_by (reverses movements and payments) |
| `sale_return` / `_line` / `_line_lot` | original_sale_id, reason, refund_method / sale_line_id, qty / lot_id, base_qty, disposition (`quarantine`\|`restock`) |
| `customer_payment` | customer_id, amount, method, reference |
| `dispensing_order` | (two-step mode) branch_id, patient_id, prescription_id, prepared_by, verified_by, status (`open`\|`paid`\|`cancelled`), sale_id |

### 8.6 Patients & prescriptions
| Table | Key columns |
|---|---|
| `patient` | mrn (per org), full_name, sex, dob or age_at_registration, phone, id_type, id_number, allergies, notes |
| `facility` | name, type, address |
| `prescriber` | full_name, licence_no, specialty, facility_id |
| `prescription` | number, patient_id, prescriber_id, facility_id, issue_date, type (`normal`\|`controlled`), serial_no (controlled), valid_until, status, attachment_ids |
| `prescription_item` | prescription_id, generic_id or product_id, dose, frequency, duration, route, qty_prescribed (base units), qty_dispensed, refills_allowed, instructions |
| `attachment` | owner_type, owner_id, file_path, mime, sha256 (files stored on disk volume, backed up) |

### 8.7 Finance, audit, integration
| Table | Key columns |
|---|---|
| `expense_category`, `expense` | name / branch_id, category_id, date, amount, method, reference, payee, attachment |
| `audit_event` | seq bigserial, occurred_at, user_id, branch_id, action, entity_type, entity_id, data jsonb, ip, prev_hash, hash (**append-only**) |
| `alert` | type (`low_stock`\|`near_expiry`\|`expired`\|`backup`\|`licence`), subject, severity, status, created_at, resolved_at |
| `job_run` | job, started_at, finished_at, status, details |
| `outbox_event` | aggregate_type, aggregate_id, event_type, payload jsonb, branch_id, created_at, published_at null |
| `idempotency_key` | key, user_id, endpoint, response jsonb, created_at (also used for non-sale writes) |

### 8.8 Key views (read models)
`v_sellable_stock` (lots sellable today, FEFO order), `v_stock_on_hand`, `v_near_expiry`, `v_controlled_register`
(running balance from the ledger), `v_batch_trace`, `v_shift_summary`.

---

## 9. ERD (core)

```mermaid
erDiagram
  BRANCH ||--o{ LOCATION : has
  GENERIC ||--o{ PRODUCT : "brand of"
  PRODUCT ||--|{ PRODUCT_UNIT : "sold/bought in"
  PRODUCT_UNIT ||--o{ PRODUCT_BARCODE : has
  PRODUCT_UNIT ||--o{ PRODUCT_PRICE : "priced by"
  PRODUCT ||--o{ BATCH : "manufactured as"
  BATCH ||--o{ LOT : "received as"
  BATCH ||--o{ BATCH_BLOCK : "blocked/recalled by"
  LOT ||--o{ STOCK_BALANCE : "held in"
  LOCATION ||--o{ STOCK_BALANCE : holds
  LOT ||--o{ STOCK_MOVEMENT : "moved by"
  SUPPLIER ||--o{ PURCHASE_ORDER : receives
  SUPPLIER ||--o{ GOODS_RECEIPT : delivers
  GOODS_RECEIPT ||--|{ GOODS_RECEIPT_LINE : contains
  GOODS_RECEIPT_LINE ||--o| LOT : creates
  SUPPLIER ||--o{ SUPPLIER_INVOICE : bills
  SUPPLIER_INVOICE ||--o{ SUPPLIER_PAYMENT_ALLOCATION : "paid by"
  SHIFT ||--o{ SALE : records
  SALE ||--|{ SALE_LINE : contains
  SALE_LINE ||--|{ SALE_LINE_LOT : "allocated from"
  SALE_LINE_LOT }o--|| LOT : consumes
  SALE ||--|{ SALE_PAYMENT : "paid with"
  SALE ||--o{ SALE_RETURN : "returned by"
  CUSTOMER ||--o{ SALE : "buys on credit"
  PATIENT ||--o{ PRESCRIPTION : holds
  PRESCRIBER ||--o{ PRESCRIPTION : writes
  PRESCRIPTION ||--|{ PRESCRIPTION_ITEM : lists
  PRESCRIPTION ||--o{ SALE : "dispensed via"
  PRESCRIPTION_ITEM ||--o{ SALE_LINE : "filled by"
  APP_USER ||--o{ SHIFT : opens
  APP_USER }o--o{ ROLE : has
  ROLE }o--o{ PERMISSION : grants
```

---

## 10. API specification (v1)

### 10.1 Conventions
- Base path `/api/v1`. JSON. Resources plural, kebab-case. **OpenAPI 3.1 generated from the shared zod contracts**, served at `/api/v1/openapi.json` with a docs page.
- Auth: session cookie + `X-CSRF-Token` header on unsafe methods.
- Writes that create posted documents require `Idempotency-Key` (UUID).
- Lists: `?q=&page=&pageSize=&sort=`, response `{ items, page, pageSize, total }`.
- Errors: `{ error: { code, message, details? } }`. Stable `code` values are part of the contract (e.g. `VALIDATION_FAILED`,
  `INSUFFICIENT_STOCK`, `LOT_NOT_SELLABLE`, `PRESCRIPTION_REQUIRED`, `PHARMACIST_VERIFICATION_REQUIRED`,
  `DISCOUNT_LIMIT_EXCEEDED`, `SHIFT_NOT_OPEN`, `DAY_CLOSED`, `PERMISSION_DENIED`, `CONFLICT`, `NOT_FOUND`).
- Dates in ISO 8601 (Gregorian). Money as **decimal strings** (`"1234.50"`), never JSON numbers. Quantities as integers.
- Document state changes are actions, not PATCHes: `POST /goods-receipts/{id}/post`, `POST /sales/{id}/void`.

### 10.2 Endpoint groups (summary)
| Group | Endpoints |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/pin-switch`, `POST /auth/logout`, `GET /auth/me` |
| Users & roles | `GET/POST /users`, `PATCH /users/{id}`, `POST /users/{id}/reset-password`, `GET/POST/PATCH /roles`, `GET /permissions` |
| Settings | `GET /settings`, `PUT /settings/{key}`, `GET/POST /tax-rates`, `GET/POST/PATCH /payment-methods`, `GET/POST /locations` |
| Catalogue | `GET/POST /generics`, `GET/POST /products`, `GET/PATCH /products/{id}`, `POST /products/{id}/units`, `POST /products/{id}/prices`, `GET /products/lookup?barcode=`, `GET /products/search?q=` (POS-optimized), `POST /imports/products` (dry-run + commit) |
| Suppliers & purchasing | `GET/POST/PATCH /suppliers`, `GET/POST /purchase-orders`, `POST /purchase-orders/{id}/send\|cancel`, `GET/POST /goods-receipts`, `POST /goods-receipts/{id}/post`, `GET/POST /supplier-payments`, `GET/POST /supplier-returns`, `POST /supplier-returns/{id}/post` |
| Inventory | `GET /stock?productId=&locationId=`, `GET /stock/lots/{id}/movements`, `POST /stock-transfers` (+`/post`), `POST /stock-adjustments` (+`/submit`, `/approve`, `/reject`), `POST /stock-counts` (+`/lines`, `/submit`, `/approve`), `POST /opening-stock` |
| Batches & expiry | `GET /batches?expiringWithinDays=`, `POST /batches/{id}/block\|unblock`, `POST /recalls`, `GET /recalls/{id}/trace`, `POST /disposals` (+`/post`) |
| POS | `POST /pos/quote` (allocates FEFO and prices without committing; returns lines, lots, totals, warnings), `POST /sales` (complete; idempotent), `GET /sales/{id}`, `GET /sales/{id}/receipt`, `POST /sales/{id}/void`, `POST /sale-returns`, `GET/POST /dispensing-orders` |
| Shifts & days | `POST /shifts` (open), `POST /shifts/{id}/cash-movements`, `POST /shifts/{id}/close`, `GET /business-days/{date}`, `POST /business-days/{date}/close` |
| Patients & Rx | `GET/POST/PATCH /patients`, `GET /patients/{id}/history`, `GET/POST /prescribers`, `GET/POST /prescriptions`, `POST /prescriptions/{id}/attachments`, `POST /prescriptions/{id}/verify` |
| Finance | `GET/POST /expenses`, `GET/POST /customers`, `POST /customer-payments`, `GET /receivables`, `GET /payables` |
| Reports | `GET /reports/{name}?from=&to=&branchId=&format=json\|csv\|xlsx\|pdf` (names listed in FR-RPT) |
| Audit & system | `GET /audit-events`, `POST /audit/verify`, `GET /alerts`, `POST /alerts/{id}/resolve`, `GET /system/status`, `GET/POST /backups`, `POST /backups/{id}/restore` (admin, confirmation token) |

### 10.3 Example contract: complete a sale
```http
POST /api/v1/sales
Idempotency-Key: 0193a5c2-…
{
  "shiftId": "…",
  "customerId": null, "patientId": "…", "prescriptionId": "…",
  "lines": [
    { "productUnitId": "…", "qty": 2, "unitPrice": "45.00", "discount": "0.00",
      "prescriptionItemId": "…", "lotOverride": null }
  ],
  "payments": [ { "paymentMethodId": "…", "amount": "50.00", "tendered": "100.00" },
                { "paymentMethodId": "…telebirr", "amount": "40.00", "reference": "8FG2K…" } ],
  "approvalTokens": []
}
→ 201 { "id": "…", "number": "B01-SAL-2026-000123", "total": "90.00", "change": "50.00",
        "lines": [ { …, "lots": [ { "batchNo": "A123", "expiry": "2027-03-31", "baseQty": 20 } ] } ] }
→ 409 INSUFFICIENT_STOCK | 422 LOT_NOT_SELLABLE | 422 PRESCRIPTION_REQUIRED | 403 DISCOUNT_LIMIT_EXCEEDED
```
The server **re-prices and re-allocates** inside the transaction. Client-sent prices are checked, not trusted
(a mismatch with the current price returns `PRICE_CHANGED` so the cashier can confirm).

---

## 11. Implementation roadmap

Each milestone ends with: tests green in CI, a demo on the reference hardware, and **your review/approval** before the next one.
Sizes are relative (S ≈ 1 week, M ≈ 2 weeks, L ≈ 3 weeks of focused work) and will be refined after approval.

| # | Milestone | Content | Exit criteria | Size |
|---|---|---|---|---|
| M0 | **Foundation** | Repo, CI, Docker Compose, migrations, layered skeleton, shared `Money`/`Quantity`/`EthiopianDate`, i18n shell, auth (sessions, PIN), RBAC, audit chain, settings, error contract, OpenAPI | Login/roles/audit work end-to-end. Calendar conversion passes the reference table. CI fully green | L |
| M1 | **Catalogue** | Generics, products, units, barcodes, prices, reference data, import (dry-run), label printing | 10k-product import < 1 min with a validation report. Search p95 ≤ 200 ms | M |
| M2 | **Purchasing & receiving + stock ledger** | Suppliers, POs, goods receipts → batches/lots/movements/balances, opening stock, payables | Ledger ↔ balance reconciliation = 0. Immutability triggers tested | L |
| M3 | **Inventory operations & expiry** | Locations, transfers, adjustments + approvals, counts, batch block/recall, quarantine, disposal, supplier returns, expiry job, alerts | Expired/recalled stock cannot be issued by any path (test matrix) | L |
| M4 | **POS** | Quote/complete, FEFO + override, units, discounts + approvals, split payments, idempotency, receipts (Amharic/English, 58/80 mm), shifts, void, returns, credit customers | Concurrency test (last unit) passes. 1–3-item sale under 15 s in a usability test. Duplicate-submit test passes | L |
| M5 | **Prescriptions & controlled medicines** | Patients, prescribers, prescriptions, verification, partial fills, two-step mode, controlled register, dispensing labels | Rx/controlled rules enforced at the API. Register matches the ledger | M |
| M6 | **Finance** | Expenses, day close & lock, receivables/payables ageing, tax configuration, management P&L | P&L reconciles to sales − lot COGS − expenses on a test dataset | M |
| M7 | **Reports & dashboard** | FR-RPT-1…9, exports, calendar-aware periods, Ethiopian fiscal year | Every report cross-checked against the ledger in tests | M |
| M8 | **Operations** | Backup/restore (L1–L3), system status, upgrade procedure, print agent (S), installer scripts, TLS setup | Restore drill from a cold machine within RTO | M |
| — | **Phase 3: QA** | Functional, integration, security (ASVS L2 checklist, ZAP), performance (5-year dataset), integrity tests, compliance checklist sign-off (§3.3) | Exit report with defects closed or accepted | M |
| — | **Phase 4: Pilot & deployment** | Installation at the pilot pharmacy, data import, staff training (role-based guides in Amharic/English, SOPs), 2–4 week parallel run | Owner sign-off: V1.0 release | M |
| V1.x | **Next** | Fiscal device/e-invoice (R8), GL export, temperature log, mobile-money API integration, insurance/CBHI | Prioritized after the pilot | — |
| V2 | **Multi-branch** | Branch transfers, HQ server, sync over the outbox, central reporting | Separate design review | — |

**Critical path:** M0 → M2 → M3 → M4. Inventory integrity has to be right before POS is built on it. **R8 (fiscal
receipts)** is the biggest regulatory risk for go-live if the pilot client is VAT-registered. It should be investigated
during M0–M2, not after.

### Risk register (top)
| Risk | Impact | Mitigation |
|---|---|---|
| Fiscal device / e-invoice obligation (R8) | Cannot go live legally for VAT payers | Confirm early. Adapter design. Choose a pilot client accordingly |
| Unclear controlled-drug forms/registers (R4) | Rework of the Rx module | Validate with a pharmacist before M5 |
| Server PC failure / power | Counter stops | UPS, tested restore, paper fallback + late entry |
| Poor master data at go-live | Wrong stock, FEFO useless | Import validation, guided opening count with batch + expiry |
| Thermal printers without Ge'ez | Unreadable receipts | Raster printing, tested printer list |
| Staff circumvent controls (shared logins) | Lost accountability | PIN switching that is fast enough that sharing has no benefit, exception reports |

---

## 12. Decisions needed from you before Phase 2

| # | Decision | My recommendation |
|---|---|---|
| D1 | **New repository** for the PMS (the session's repo is the Bookstore ERP) | Create a separate repo (e.g. `pharmacy-pms`) and reuse the Bookstore ERP's proven patterns (layering, Kysely, shared zod contracts, Money, ADR process) without sharing code at runtime |
| D2 | Server platform (G27) | Ubuntu Server LTS + Docker Engine on a dedicated mini-PC. Browsers on counter PCs |
| D3 | Counter mode (G14) | Support both. Default **single step** |
| D4 | Fiscal receipts (R8) | Internal receipts in V1, fiscal adapter in V1.x, **unless** the pilot client is VAT-registered. Then it moves into V1 scope |
| D5 | Credit sales (G21) | Institutional credit customers in V1. Individual patient credit off by default |
| D6 | Returns to stock (G15) | Quarantine by default. Pharmacist may restock sealed, in-date items |
| D7 | Near-expiry sale block (G6) | Warn only by default. Block configurable |
| D8 | EFDA registration no. (R12) | Optional field + report, not a sale block |
| D9 | Offline-first terminals (G28) | Not in V1. LAN server + UPS + paper fallback with late entry |
| D10 | Tenancy (§7.1) | Single organization per installation (no SaaS multi-tenancy) |
| D11 | Pilot pharmacy and compliance reviewers (§3.3) | Name a pilot site, a licensed pharmacist and a tax adviser to validate R2–R12 |
| D12 | Language default | Amharic UI by default, English available per user. Drug names as registered |

On approval (with any changes), Phase 2 starts with **M0**: I will first write the ADRs for the decisions above,
then implement the foundation.
