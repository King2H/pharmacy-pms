# V1 acceptance test

Status: **the system acceptance test passed; the user acceptance test is not yet run.** Done on 30 December 2026,
at `main` 58a6c94 plus the acceptance journey added with this report. Part of epic #11.

This is the final evaluation of V1 against its requirements (Phase 1 §6) before the pilot. It has two parts:

- **The system acceptance test**: every V1 requirement traced to the evidence that shows it works, and the whole
  test suite run again on the production images. Development ran it; the results are in §1 and §2.
- **The user acceptance test**: the owner and the pilot pharmacist work through the pharmacy's daily tasks on the
  pharmacy's own PC, and sign each one off (§4). Only they can run it.

V1 is not declared production-ready by this report. The release gates of [pilot-readiness.md](pilot-readiness.md)
still apply; this report closes none of them by itself. The owner decides.

**V1's scope.** One community pharmacy, one PC that is both the server and the counter, in Amharic and English
(Phase 1 §1). Backups stay on that PC, and the weekly USB rotation is the off-site copy ([backup.md](backup.md)).
What V1 leaves out is listed in Phase 1 §1.2 and in §3 below.

## 1. What was run

All on the production images (`deploy/compose.yml`), through Caddy over HTTPS, as a counter PC sees the server.

| Check | Result |
|---|---|
| Lint, typecheck (API, web, E2E) | Passed |
| API integration tests on PostgreSQL 18, with row-level checks and the authorization matrix | Passed: 1,541 tests in 122 files |
| Shared rules (money, quantities, calendar, FEFO, pricing, tax): unit tests, 100% coverage gate | Passed: 358 tests, 100% statements, branches, functions and lines |
| Web component tests | Passed: 384 tests |
| Production build | Passed |
| E2E journeys 1–4: installation, counter sale, accessibility (am, en), receiving and dispensing walkthroughs | Passed: 5 tests |
| **E2E journey 5, acceptance** (new, below) | Passed (43 s) |
| Backup check: encrypted backup, verified restore onto a new server | Passed: restored onto an empty stack; `Audit chain intact` (85 events), `Stock ledger sound`; a restore over a running pharmacy is refused |
| Point-in-time restore check | Passed: restored to the moment between two sales; RTO 21 s |
| CI on the pull request: the above, plus the power-loss and the upgrade-and-rollback jobs | Runs when the pull request is opened |

### The acceptance journey

`e2e/journeys/05-acceptance.spec.ts` walks the daily workflows of Phase 1 §5 that journeys 1–4 do not, each
checked by what it changed in the stock or the documents, not only by what the screen shows:

| Workflow | What the journey does | Checked |
|---|---|---|
| §5.7 Stock count | The store keeper starts a blind count of a product and finds 3 tablets fewer than the ledger. They cannot post their own count; the owner reviews and posts it. | Stock on hand goes down by 3 |
| §5.5 Batch block | The owner blocks the only batch of a prescription medicine, with a reason and a reference. | Sellable stock is 0; the server refuses a sale from it (409); after unblocking it sells again |
| §5.4 Expiry | A lot expiring in two months is received. | It is on the near-expiry report |
| §5.4 Quarantine and disposal | It is moved to Quarantine, then disposed of by incineration with two witnesses and an authority reference. | Quarantine stock is not sellable; the disposal takes it out of stock |
| §5.1 Purchasing | A purchase order to the supplier, found by search, saved and marked as sent. | Its status is *sent* |
| Expenses | Water paid from the drawer of the open shift. | The expense is recorded |
| §5.2 Counter | A prescription medicine added without its prescription is stopped at the counter; an over-the-counter sale completes and its receipt prints in Amharic. | The prescription warning; the sale number; the receipt |
| Reports | Stock movements show the lot's whole story; the sales report, profit and loss, stock valuation, controlled register and exceptions report open for the period. | No error on any |
| Every screen | Every page in the owner's menu (more than 50) is opened. | Each shows its title and no error |
| Integrity | The installer's two server checks. | `Audit chain intact`; `Stock ledger sound` |

Journeys 1–4 already cover, on the same images:

- the first installation;
- users, roles and what each role may open;
- two-step sign-in;
- the keyboard sale with discounts, hold and recall, void, return and a credit sale;
- the receipt and its COPY;
- the day close;
- receiving goods;
- a prescription dispensed in two steps with the pharmacist's verification and the allergy check;
- accessibility in both languages.

## 2. Requirements traceability

Every *must* (M) requirement of Phase 1 §6.1, and every non-functional requirement of §6.2, with where it was
built and what shows it works. "E2E n" is journey n on the production images; every issue named is closed, with
its API and web tests in CI.

Result: **Met**, with evidence; **Partly met**, with what is missing; **Not met**.

### 2.1 Functional requirements

| ID | Requirement (short) | Built in | Evidence | Result |
|---|---|---|---|---|
| FR-PRD-1 | Generics and brands; search by brand, generic, barcode, code | #38, #41 | Search p95 14 ms ([performance.md](performance.md)); E2E 2, 5 | Met |
| FR-PRD-2 | Product attributes, product class, tax category | #37, #38, #129 | API tests; E2E 4 (Rx product) | Met |
| FR-PRD-3 | Base and pack units, selling price per unit | #39, #40 | E2E 2 (tablet and strip) | Met |
| FR-PRD-4 | Several barcodes per unit, internal barcodes, labels | #39 | E2E 2 (generated barcode scanned) | Met |
| FR-PRD-5 | Price history, maximum markup | #40 | API tests | Met |
| FR-PRD-6 | Minimum stock and reorder level | #40, #83 | API tests; dashboard low-stock tile | Met |
| FR-PRD-7 | CSV/Excel import with a dry run | #42 | 10,000-row import test; E2E 2, 4 | Met |
| FR-PRD-8 | Deactivate, never delete | #38 | API tests | Met |
| FR-INV-1 | Stock by location and lot, shown in packs | #51 | E2E 5 (count by lot and location) | Met |
| FR-INV-2 | Append-only ledger, every change from a document | #51 | `ledger-check` in E2E 1, 5 and the backup check | Met |
| FR-INV-3 | Transfers between locations | #63 | E2E 5 (to Quarantine) | Met |
| FR-INV-4 | Adjustments with reasons and approval limits | #65 | API tests | Met |
| FR-INV-5 | Blind counts with variance approval | #66 | E2E 5 (counter ≠ poster) | Met |
| FR-INV-6 | Low-stock alerts and reorder suggestions | #83, #52 | API tests; dashboard | Met |
| FR-INV-7 | Valuation at lot cost, as of any date | #69 | Cross-checks against the ledger (#140); E2E 5 | Met |
| FR-BAT-1 | Batch and expiry on every stock entry | #51, #53 | E2E 4 | Met |
| FR-BAT-2 | FEFO, with audited override | #70 | Stock-out test matrix; concurrency test | Met |
| FR-BAT-3 | Expired, recalled, blocked, quarantined never sold | #64, #67, #70 | E2E 5 (blocked: refused by the server) | Met |
| FR-BAT-4 | Near-expiry alerts, expiry calendar | #67 | E2E 5 | Met |
| FR-BAT-5 | Block/unblock, recall trace | #64, #140 | E2E 5; trace both ways (#140) | Met |
| FR-BAT-6 | Disposals; supplier returns from Quarantine | #68 | E2E 5 (disposal) | Met |
| FR-POS-1 | Barcode and search ≤ 200 ms, keyboard-first | #41, #88 | p95 14 ms; E2E 2 by keyboard | Met |
| FR-POS-2 | Sell in any unit, FEFO shown, partial lots | #87, #88 | E2E 2 | Met |
| FR-POS-3 | Split payments, references for non-cash | #87, #122 | E2E 2 (cash and credit) | Met |
| FR-POS-4 | Discounts with role limits and approval | #89 | E2E 2 | Met |
| FR-POS-5 | Hold and recall | #91 | E2E 2 | Met |
| FR-POS-6 | Idempotent completion | #87, #186 | API tests | Met |
| FR-POS-7 | Receipt 58/80 mm, Amharic/English, COPY | #90 | E2E 2, 5 | Met |
| FR-POS-8 | Void and returns as reversals | #92 | E2E 2 | Met |
| FR-POS-9 | Credit sale within the limit | #93 | E2E 2 | Met |
| FR-PUR-1 | Suppliers | #50 | E2E 4 | Met |
| FR-PUR-2 | Purchase orders, draft to closed, print | #52 | E2E 5 | Met |
| FR-PUR-3 | Goods receipts with or without an order, bonus, invoice no. | #53 | E2E 4 | Met |
| FR-PUR-4 | Payables: invoices, payments, withholding, credit notes, ageing | #54, #186 | API tests | Met |
| FR-PUR-5 | Supplier returns | #68 | API tests | Met |
| FR-PUR-6 | Purchase history, last cost | #55 | API tests | Met |
| FR-RX-1 | Patients, allergies | #109, #160 | E2E 4 | Met |
| FR-RX-2 | Prescribers and facilities | #110 | E2E 4 | Met |
| FR-RX-3 | Prescriptions: items, partial fills, validity, scan | #111 | API tests; backup check (scan restored byte for byte) | Met |
| FR-RX-4 | Pharmacist verification recorded | #112, #113 | E2E 4 | Met |
| FR-RX-5 | Dispensing history, controlled register | #114 | E2E 5 (register opens) | Met |
| FR-FIN-1 | Payment methods as data | #85 | API tests | Met |
| FR-FIN-2 | Shifts, pay-in/out, variance, day close and lock | #86, #94 | E2E 2 | Met |
| FR-FIN-3 | Expenses with category, method, attachment | #127 | E2E 5 | Met |
| FR-FIN-4 | Receivables and payments received | #128 | API tests | Met |
| FR-FIN-5 | Tax configuration, snapshot on documents | #129 | API tests | Met, configured per CA-17 |
| FR-FIN-6 | Management P&L | #130 | Reconciliation tests; E2E 5 | Met |
| FR-RPT-1 | Sales report | #135 | Cross-checks (#140); E2E 5 | Met |
| FR-RPT-2 | Stock, valuation, movements, slow stock | #69, #137 | E2E 5 | Met |
| FR-RPT-3 | Expiry, value at risk, disposals | #67, #68 | E2E 5 | Met |
| FR-RPT-4 | Batch trace both ways | #140 | API tests | Met |
| FR-RPT-5 | Purchasing by supplier and product, ageing | #54, #140 | API tests | Met |
| FR-RPT-6 | Gross margin by product, category, period | #136 | API tests | Met |
| FR-RPT-7 | Controlled and prescription registers | #114 | E2E 5 | Met |
| FR-RPT-8 | Exceptions by user | #138 | E2E 5 | Met |
| FR-RPT-9 | Dashboard | #139 | E2E 5 | Met |
| FR-RPT (all) | Either calendar; CSV, Excel and PDF export | #140 | PDF is the browser's *print to PDF* of the printable page | Met |
| FR-USR-1 | Users, roles, permissions, qualification, licence | #19, #100 | E2E 1 | Met |
| FR-USR-2 | Password and PIN, lockout, idle lock, forced change | #18 | E2E 1, 2 | Met |
| FR-AUD-1 | Audit of documents and security events, patient reads | #20, #117 | E2E 1 | Met |
| FR-AUD-2 | Append-only, hash-chained, verified by a command | #20 | `audit-verify` in E2E 1, 5 | Met |
| FR-AUD-3 | Encrypted backups, restore tool, status on the dashboard | #151, #155, #188 | Backup check; PITR check; restore drill RTO 56 s, PITR RTO 32 s | Met; on-site parts open (§3) |
| FR-LOC-1 | Amharic and English, per user | #21 | E2E 1, 3 | Met; Amharic texts need a native review |
| FR-LOC-2 | Ethiopian/Gregorian dates, fiscal year in reports | #15, #21, #140 | 100% coverage of the calendar rules; E2E 5 | Met |
| FR-LOC-3 | ETB formatting | #15 | E2E 2 | Met |

The two *should* (S) requirements left out: FR-BAT-7 (GS1 DataMatrix parsing) and FR-POS-10 (a local print agent
for silent printing and the cash drawer). Receipts print through the browser. FR-RX-6 (dispensing labels, S) was
built (#115).

### 2.2 Non-functional requirements

| ID | Requirement | Evidence | Result |
|---|---|---|---|
| NFR-1 Performance | Search p95 ≤ 200 ms, sale p95 ≤ 500 ms, 6 terminals | 14 ms and 41 ms with 6 tills ([performance.md](performance.md)) | Met on a cloud machine; repeat on the pharmacy PC |
| NFR-2 Capacity | 15k products, 50k lots, 5 years (≈ 4M movements) | The restore drill used 150,000 sales (1.4 GB); the 5-year dataset itself was not loaded | **Partly met** (§3, gap 1) |
| NFR-3 Integrity | No negative stock, atomic documents, last unit sold once | Database constraints; concurrency test (#70); ledger check | Met |
| NFR-4 Availability | Survives power loss; services restart | Power-loss CI job; `restart` policies | Met in CI; plug-pull drill on site open (#158) |
| NFR-5 Recovery | RPO ≤ 15 min (WAL), ≤ 24 h guaranteed; RTO ≤ 1 h | WAL every 5 min; restore RTO 56 s; PITR RTO 32 s ([restore-drill.md](restore-drill.md)) | Met on a cloud machine; repeat on the pharmacy PC |
| NFR-6 Security | Argon2id, HTTP-only cookies, CSRF, HTTPS, least privilege, ASVS L2 | #18, #170, #181, #184; ZAP with no High alert; threat model (#179) | Met; threat model awaits approval |
| NFR-7 Usability | Keyboard POS, 1366×768, targets ≥ 40 px | E2E 2 by keyboard at 1366×768; axe on 10 core screens (#173); 40 px minimum in the styles | Met; users not yet trained |
| NFR-8 Browser | Current Chrome, Edge, Firefox; nothing installed on counter PCs | All E2E runs are in Chromium (Chrome and Edge's engine) | **Partly met**: Firefox not tested (§3, gap 2) |
| NFR-9 Maintainability | Strict TypeScript, layers, ≥ 90% coverage of domain rules | Strict mode; module boundary lint (#49); 100% coverage gate on the shared rules | Met |
| NFR-10 Upgrades | Versioned releases, forward-only migrations after a backup | Upgrade-and-rollback CI job; [upgrade.md](upgrade.md) | Met |
| NFR-11 Observability | Logs, health endpoint, status page | #16, #155, #188 | Met |

## 3. Gaps and what closes them

The acceptance test found no failure in what was built. These remain, and none is fixed by this report:

1. **NFR-2, the 5-year dataset was not loaded.** The largest test so far is the restore drill's 150,000 sales.
   - What closes it: a capacity run that loads 15,000 products, 50,000 lots and about 4 million movements, then
     repeats the search, sale and report timings. It is development work, and needs the owner's approval as an issue.
   - For a beginner pharmacy, this volume is years away; the pilot is not held up by it.
2. **NFR-8, Firefox was not tested.** Every run used Chromium.
   - What closes it: use Chrome or Edge on the pharmacy PC, which the user manual says. Alternatively, run the
     journeys in Firefox, which needs the Firefox browser added to the test machine.
3. **Not built in V1 (Phase 1 §1.2, and the owner's decisions):**
   - fiscal device and e-invoicing (FR-POS-11, CA-17);
   - telebirr, CBE Birr and M-Pesa links: payments are recorded with their reference;
   - insurance claims;
   - drug interaction checks;
   - several branches;
   - the automatic off-site copy (#188 part 4, deferred to V2 on 30 December 2026);
   - GS1 DataMatrix and the print agent (S).
4. **Measured on a cloud machine, not the pharmacy PC:** the load test, the restore drill and the PITR drill.
   The owner repeats them on site ([pilot-readiness.md](pilot-readiness.md), §4).

## 4. User acceptance test (owner and pilot pharmacist)

Run on the pharmacy's own PC, after installation ([deployment.md](deployment.md)), with the pharmacy's real
products where possible. Follow the [user manual](user-manual.md). For each test, write **P** (passed) or **F**
(failed) and your initials. A failure gets a note: what you did, what you saw, and the time.

Before you start:

- [ ] The PMS is installed with new passwords, and the first administrator has signed in.
- [ ] The owner, a pharmacist, a cashier and a store keeper each have their own user.
- [ ] A few products are imported, with opening stock.
- [ ] The receipt printer is connected and prints a test page.

| # | Who | Task | Expected result | P/F | Initials |
|---|---|---|---|---|---|
| U1 | Administrator | Sign in for the first time, set up two-step sign-in, choose a password | The home page; ten recovery codes shown once | | |
| U2 | Administrator | Add a cashier with the Cashier role | A one-time password is shown; the cashier sees only sales pages | | |
| U3 | Owner | Import products from the Excel template, dry run first | The dry run lists errors without saving; the import then adds them | | |
| U4 | Owner | Set a selling price for a tablet and a strip | The counter shows both prices | | |
| U5 | Store keeper | Receive goods from a supplier with batch and expiry | Stock goes up by the quantity received | | |
| U6 | Cashier | Open a shift with an opening float | The counter opens | | |
| U7 | Cashier | Sell three items by keyboard: scan, change a quantity, pay cash | Done in under 15 seconds; the change is right | | |
| U8 | Cashier | Print the receipt (F9), then print it again | The second print says COPY; Amharic prints correctly | | |
| U9 | Cashier | Give a discount above your limit | Someone whose limit covers it approves with their username and PIN; you cannot approve your own | | |
| U10 | Cashier | Hold a sale, serve another customer, recall it | The held sale comes back as it was | | |
| U11 | Cashier | Take a mobile money payment | The transaction reference is required | | |
| U12 | Pharmacist | Add a patient with an allergy, and a prescription | The allergy shows when dispensing | | |
| U13 | Pharmacist | Dispense the prescription; verify it | The sale records you as the verifying pharmacist | | |
| U14 | Cashier | Try to sell a prescription medicine without a prescription | The counter refuses | | |
| U15 | Pharmacist | Print a dispensing label | The label shows the patient and the directions in Amharic | | |
| U16 | Pharmacist | Open the controlled drug register for this month | Every controlled sale is listed, with the patient and prescriber | | |
| U17 | Store keeper | Count a shelf (blind) with one difference | You cannot post it; the owner can, and the stock changes | | |
| U18 | Owner | Block a batch | The counter can no longer sell it | | |
| U19 | Owner | Move expired stock to Quarantine and record its disposal with witnesses | It leaves the stock; the disposal can be printed | | |
| U20 | Cashier | Return an item from a sale | The refund is right; the item goes to Quarantine | | |
| U21 | Cashier | Close the shift with a blind cash count | The variance is shown after you count | | |
| U22 | Owner | Close the day | Nothing more can be dated on that day | | |
| U23 | Owner | Read the sales report and the P&L for the day, in the Ethiopian calendar; export to Excel | The totals match the day close | | |
| U24 | Owner | Switch to Amharic and back | Every screen used today reads correctly in Amharic | | |
| U25 | Owner | Open the system status page | Last backup within a day; WAL archiving on; no warning | | |
| U26 | Owner | Copy the newest backup to the USB drive, and take the drive away | Two files copied, both `.gpg` | | |
| U27 | Owner | Switch to paper for an hour, then enter the paper sales late | Each late sale is dated on the day and time written on its slip ([paper-fallback.md](paper-fallback.md)) | | |
| U28 | Administrator | Run the two server checks ([deployment.md](deployment.md)) | `Audit chain intact`; `Stock ledger sound` | | |

### Sign-off

| | Name | Signature | Date |
|---|---|---|---|
| Owner | | | |
| Pilot pharmacist | | | |

Failures and their notes:

| # | What happened | Decided |
|---|---|---|
| | | |
