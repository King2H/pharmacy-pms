# Development setup

PostgreSQL runs in Docker; Node.js and Vite run directly on your machine, which is faster and easier to debug.
The steps are written for **Windows 10/11 with VS Code**; on macOS or Linux the commands are the same.

## 1. Install the tools (once)

| Tool | Version | Notes |
|---|---|---|
| [Node.js](https://nodejs.org/) | 24 LTS (`.nvmrc`) | With [nvm-windows](https://github.com/coreybutler/nvm-windows): `nvm install 24` then `nvm use 24`. Includes npm 11. |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | current | Only for the development database. Production servers run Docker Engine on Ubuntu (ADR-0005). |
| [Git](https://git-scm.com/) | current | |
| VS Code | current | Recommended extensions: ESLint, Prettier. |

Check: `node -v` shows `v24.x`, `npm -v` shows `11.x`, `docker version` answers.

## 2. Get the code and dependencies

```bash
git clone https://github.com/King2H/pharmacy-pms.git
cd pharmacy-pms
npm ci
```

`npm ci` installs exactly what `package-lock.json` lists and leaves it unchanged; `npm install` may rewrite it.

npm 11 runs a package's install script only once it is approved in `allowScripts` in the root `package.json`. The
approval names an exact version: when an update changes the version of a package listed there (today only esbuild,
whose script checks its platform binary), update the entry in the same change, or npm warns again at install.
npm 10 ignores the setting.

## 3. Database

```bash
copy .env.example .env           # macOS/Linux: cp .env.example .env
docker compose up -d postgres    # PostgreSQL 18 on localhost:5433
npm run migrate                  # apply migrations, as the owner (MIGRATION_DATABASE_URL)
npm run db:app-role              # create the API's own user (DATABASE_URL), after migrating
```

A fresh database has no pharmacy in it. Set one up once: copy `docs/setup.example.json`, fill in the organization
and its first branch, and run

```bash
npm run setup -- my-setup.json   # organization, first branch (e.g. B01) and its Dispensary, Store and Quarantine
```

It runs as the API's user, refuses a second run (`ALREADY_SET_UP`), and creates no demo data.
`GET /api/v1/setup/status` answers `{ "configured": true }` afterwards. Give the file's full path if it is not in the
project folder, e.g. `npm run setup -- "C:\Users\<you>\Desktop\pharmacy-setup.json"`.

Then create the first administrator. There is no default password: the command prints a one-time password once,
and it must be changed at the first sign-in. This user gets the Administrator role (users, roles, settings,
backups, audit log) and no selling or stock work (separation of duties). The administrator then adds the people who
work in the pharmacy under **Administration → Users → Add user**: username, full name, language, qualification
(a pharmacist or druggist needs a licence number) and roles, such as Cashier, Pharmacist, Druggist / Technician or
Owner / Manager for selling. A one-time password is shown once, to hand over in person; it must be changed at the
first sign-in. Opening a user changes their roles, deactivates them or resets their password.

```bash
npm run create-admin -- admin "Your Full Name"
```

Sign in with `POST /api/v1/auth/login` (`{ "username": "admin", "password": "<one-time password>" }`). Until the
password is changed (`POST /api/v1/auth/password`), every other request answers `PASSWORD_CHANGE_REQUIRED`. Session
rules (cookie, CSRF header, idle lock, PIN switch) are in `docs/api-errors.md` and ADR-0009; permissions and roles
in ADR-0010. `GET /api/v1/auth/session` lists what the signed-in user may do (`permissions`).

Two-step sign-in ([two-step-sign-in.md](two-step-sign-in.md)) is on: the first administrator sets it up at the first
sign-in, with any authenticator app (or `oathtool --totp -b <key>`). To work without it in development, turn off
`security.two_step_required` on the Settings page. `MFA_KEY` in `.env` (copied from `.env.example`) encrypts the keys.
The API tests run with it off (`resetBusinessData` in `tests/fixtures.ts`); a suite that needs the installed
settings, such as `auth/twoStep.test.ts`, calls `useInstalledSettings`.
`npm run break-glass -- admin` gives an administrator a new one-time password and removes their two-step sign-in.

Sign-ins, failed sign-ins and changes to users, roles and settings are recorded in the audit trail
(`GET /api/v1/audit-events`, permission `audit.view`). Check that nobody has changed it with:

```bash
npm run audit:verify
```

It prints `Audit chain intact` or, with exit code 1, the first event that was changed or removed (ADR-0011).

There are two database users, on purpose (ADR-0002):

| User | In `.env` | Used for |
|---|---|---|
| `pms` (owner) | `MIGRATION_DATABASE_URL` | Migrations, creating the API's user, creating the test database. |
| `pms_api` | `DATABASE_URL` | The API and the tests. A member of `pms_app`: it can read and write data but cannot change the schema. |

The API **refuses to start** if `DATABASE_URL` is the owner or a superuser, and says why.

After writing a migration, run `npm run migrate`, then `npm run db:types` to regenerate
`apps/api/src/db/types.generated.ts`, and commit both. Never edit the generated file; CI checks it is current.
Migrations are forward-only: a mistake is fixed by a new migration.

After changing an API contract (`packages/shared/src/contracts`) or `apps/api/src/openapi/operations.ts`, run
`npm run openapi` and commit `docs/api/openapi.json`; a test fails if it is stale. Browse the API description at
http://localhost:3000/api/v1/openapi.json (paste it into any OpenAPI viewer).

### Reference dataset (search at pharmacy scale)

A real pharmacy carries thousands of products. To try search at that size on your own database:

```bash
npm run db:reference-data
```

It loads 15,000 generated products (50 common generics, units with barcodes, some Amharic brand names) into an
**empty** catalogue, and refuses one that already has products. `npm run db:reference-data -- 5000` loads another count. The
products are made up: never load them into a pharmacy's real database. The API test
`search.performance.test.ts` loads the same dataset and checks that search answers within 200 ms (95th percentile).

### Importing a product list

A pharmacy that already has a product list loads it from **Products → Import** (`catalog.manage`):

1. Download the Excel or CSV template. The Excel template's Help sheet says what each column takes.
2. Fill in one product per row (`brand_name`, `category` and `product_class` are required) and choose the file.
3. Review the check. Errors (a wrong class, an unknown dosage form, a code that is taken) must be corrected in the
   file. Warnings (a product that looks like one that exists, a new generic) are for review.
4. Confirm any new generics and manufacturers, then import. All rows are imported, or none.

Products are imported without units, barcodes or prices; add them on each product page. The API test
`productImport.performance.test.ts` checks that 10,000 products are checked and imported in under a minute.

### Importing a supplier list

**Suppliers → Import** (`purchasing.manage`) works the same way, with its own template. Only `name` is required.
Errors: an invalid TIN (ten digits), phone, e-mail or payment terms (whole days, 0 to 365), or a code, name or TIN that
another supplier or another row already has. A supplier without a TIN is a warning: withholding and tax reports
need it. Suppliers without a code get the next of the S00001 series.

### Loading opening stock

**Opening stock → Load opening stock** (`inventory.adjust`) brings the stock counted at go-live in, with the same
check-then-confirm steps. One row per batch and location: the product (code or barcode), the unit counted (empty: the
base unit, or the barcode's pack), quantity, batch number, expiry as printed (`2027-03-15`, `15/03/2027` or a month,
`03/2027`, which means the end of that month), and the cost of one of the unit counted. The location is the sales
location unless named; expired stock can only go to Quarantine. Warnings: expiry within 180 days, a product the
branch already holds, a repeated row. Posting creates one `OPN` document that never changes; correct a mistake with
a stock adjustment. Check that stock balances still match the ledger with:

```bash
npm run ledger:check
```

### Purchase orders

**Purchase orders → New order** (`purchasing.manage`) orders from one supplier for the signed-in branch, in purchase
units (a box, a carton). **Add what needs reordering** fills lines for products at or below their reorder level:
usable stock (not in Quarantine, expired, blocked or recalled) plus what open orders still bring. It orders the reorder quantity, or
enough to reach twice the level if none is set, rounded up to the product's largest purchasable unit. Expected costs are optional.
A draft can be changed; **Mark as sent** records that it went to the supplier and fixes the lines.
A sent order can be cancelled with a reason; a partly received one can be closed when the rest will not come.
**Print** gives an A4 order (the browser's print dialog also saves it as PDF). Finance may read orders.

### Receiving goods

**Goods receipts → Receive goods** (`purchasing.manage`), or **Receive goods** on a sent order, which fills in what is
still to come. Scan a barcode (or search) to add a line in the pack scanned; enter the batch, the expiry as printed
(`2027-03-15`, `15/03/2027` or `03/2027`), the paid and bonus quantities, the invoiced cost of one paid unit and the
location. **Save draft** keeps it; the receipt's page then lists what posting would say:

- errors to correct: no invoice number or date, an invoice already received from that supplier, an expired line, a
  manufacturing date after today or not before the expiry;
- warnings to confirm: expiry within the longest near-expiry threshold (`expiry.near_expiry_days`), a cost that
  differs from the product's last cost at the branch by more than `purchasing.cost_change_warn_percent` (20 %), a
  selling price below the new cost, more than is still on the order, a line not on the order.

**Post the receipt** brings the stock in, at one cost per base unit: the paid amount spread over paid and bonus units
(setting `purchasing.bonus_dilutes_cost`; off, the bonus is a separate lot at no cost). The order counts the paid
units and becomes partly received, or closed when everything came. A posted receipt never changes.
Enter the **VAT on the supplier's invoice** as printed (0 if none): posting makes the receipt's total plus that VAT
payable to the supplier.

### Paying suppliers

**Payables** (`finance.manage`; auditors with `reports.all` read) shows what each supplier is owed by days past the
due date (not yet due, 1–30, 31–60, 61–90, over 90). Every posted receipt with something to pay becomes a supplier
invoice, due after the supplier's payment terms. **Pay a supplier**: choose the supplier, tick the invoices and the
amount to settle on each (a part is fine), the method and its reference (every method but cash, see Payment references below). With withholding switched on
(`payables.withholding_enabled`; the rate and the threshold before VAT in force on the payment date come from
**Tax settings**, below), the form shows what is
withheld and what is left to pay; what is withheld settles the invoice too. On an invoice, **Add a credit note**
lowers it by up to what is open (a damaged or short delivery, a price correction). A payment or credit note entered
by mistake is **voided** with a reason, never changed or deleted.

### Tax settings and the tax summary

**Tax settings** (Finance menu; administrators with `settings.manage` change, `finance.manage` and auditors with
`reports.all` read) shows the tax regime (VAT, turnover tax or presumptive, chosen at setup) and the rates in force
today: VAT, turnover tax, and withholding with its threshold. Every change starts on a **later day** (a regime on the
first day of a Gregorian or Ethiopian month), needs a **second administrator's approval** with a reason, and is kept
in the audit log; a scheduled change can be withdrawn, with an approval, until it starts. A sale applies the regime,
rate and product tax category in force on its business date and keeps them; a return uses the sale's. Under VAT,
prices include VAT and receipts show it; under the other regimes documents show no tax line.

A product's **tax category** (standard, exempt, zero-rated) is changed on the product page (`catalog.manage`): from
tomorrow or later, with a reason, audited; the edit form no longer changes it.

**Tax summary** (`finance.manage`, `reports.all`) totals a Gregorian or Ethiopian month by day, or an Ethiopian fiscal
year (from Hamle 1) by month: sales, returns, net sales; under VAT, output VAT (by rate and category), input VAT
(supplier invoices less credit notes, plus expenses) and the difference; under turnover tax, the tax on net sales.
It is **for the tax adviser's review, not a filed return**.

### Profit and loss

**Profit and loss** (Finance menu, #130, FR-FIN-6; `finance.manage` and `reports.all`) is a **management report, not
a statutory financial statement**. Choose a day, a Gregorian or Ethiopian month, an Ethiopian fiscal year (from Hamle 1)
or any range up to two years, for this branch or all branches, and optionally compare with the period before (the day,
month or year before, or a range of the same length). Every figure is read from the documents and the stock ledger
of the period, by **business date**, never stored, so a figure reads the same every time once its days are closed.

- **Net sales:** sales less returns, net of discounts, with cash rounding; voided sales are left out entirely. Under
  VAT, output VAT is shown and gross profit starts from net sales before VAT.
- **Cost of sales:** each lot at its own cost, from the sale movements, less the cost of restocked returns.
- **Stock losses** at cost, each on its own line: damage, breakage, loss, stock found (a gain), corrections, count
  differences, expired stock destroyed and other disposals.
- **Expenses** by category (less their VAT on VAT days). Outside VAT, the VAT on supplier invoices less credit notes
  is a cost of its own, *VAT on purchases not recovered*.
- **Gross profit, margin and net profit.**

Left out: depreciation, accruals and prepayments, income tax, owner's drawings and loan repayments, and supplier
returns (they take stock back at cost, so they neither make nor lose money). Cost of sales, stock losses, gross and
net profit need `costs.view`; without it the report shows revenue and expenses only. Each line opens on the documents
behind it (sales, returns, adjustments, counts, disposals, expenses, supplier invoices and credit notes), and the report
exports to Excel and prints.

### Profitability

**Profitability** (Finance menu, #136, FR-RPT-6; `costs.view`) shows gross profit by **product**, **category** or
**day** for the shared period choice (a day, a month in either calendar, an Ethiopian fiscal year or a range), for this
branch or all branches. Each row has net sales before VAT (sales less returns, voided sales left out), cost of sales at
each lot's own cost from the stock ledger less restocked returns, gross profit and margin. Rows come **lowest gross
profit first**, and can be sorted by margin or net sales; a row below cost is marked *Below cost*. The totals, after
the cash rounding line, equal the net sales, cost of sales and gross profit of the profit and loss report for the same
period (a test checks). A row opens on its sales and returns, each linked to its receipt. The report exports to Excel
and CSV and prints. It needs `costs.view` alone, like the stock valuation, because it shows costs; a role that sees
costs may see the margins they make.

### Exceptions by user

**Exceptions by user** (Admin menu, #138, FR-RPT-8; `audit.view`) is what a manager reviews about each user for the
shared period choice, for this branch or all branches. It is read from the documents and the audit log; nothing is
stored. For each user who has any, it gives a count and, where there is one, an amount:

- drawer **shortages** and **overages** at shift close (the shift's variance, with its note);
- **voids** (the voided sale's total) and **returns**;
- **discounts**, and those **above the user's limit** that needed an approval (who approved, and why);
- lots chosen over **FEFO** (from the audit log; a count, with the reason) and payment **references taken again**
  with an approval (`payments.reuse_reference`; a count, with the reference);
- **stock adjustments above the role's limit**, approved by a second user.

Each figure opens its documents, linked to the sale, shift or adjustment. Prices are not overridden at the counter
(a lower price is a discount), so price overrides are counted as discounts. A user whose voids or discounts, as a
share of what they rang up in the period (voided sales included), are above the settings
`reports.void_share_flag_percent` (5 % at first) or `reports.discount_share_flag_percent` (10 %) is flagged and
listed first; a setting left empty flags nothing. The report exports to Excel and CSV and prints. Its counts and
amounts agree with the documents and the audit log (a test checks). It needs `audit.view` alone (the owner, the
auditor and the administrator have it): what it shows is drawn from the audit trail.

### Dashboard

The **home page** (#139, FR-RPT-9) opens on what needs attention today at the signed-in branch. It is one request
(`GET /api/v1/dashboard`), read again every minute while the page is open; nothing is stored. Each tile links to the
page its figures come from, and shows only to users whose role opens that page (the tile's rule is the page's own
rule in `navigation.ts`; a test checks they agree). Each figure is read with the same use case as that page, so the
two agree (a test checks each one):

| Tile | Figures | Page |
| --- | --- | --- |
| Today's sales | net sales, number of sales and the average sale, against the same weekday last week (a seller sees their own, as in the sales report) | Sales report |
| Takings by payment method | today's net by method, as in the day close | Day close |
| Open shifts | how many, and the first ten (number, cashier, drawer, opened) | Shifts |
| Prescriptions waiting | dispensing orders to verify and to pay | Dispensing orders |
| Low stock | products at or below their reorder level (the #83 alert's definition) | New purchase order (*Add what needs reordering*) |
| Expiry | lots within the longest near-expiry threshold, and expired lots, with their value at cost for `costs.view` | Near expiry |
| Stock counts to approve | counts submitted for review | Stock counts |
| Prices to review | products waiting for a price decision | Price review |
| Supplier invoices due | unpaid invoices overdue (the payables ageing's past-due buckets) and due in the next seven days, at what is left open | Payables |

Pending approvals are the stock counts and the prices waiting for a decision; a discount or a void above a limit is
approved on the spot at the counter, so none waits. A role with no tile (the administrator) sees the home page as
before. The branch's open alerts stay under the tiles.

### Payment methods and credit customers

**Payment methods** (`finance.manage`; report readers read) are how the counter takes money, in the order it
offers them: Cash, telebirr, CBE Birr, Bank transfer and Credit come with every install. Add one (a card terminal,
another wallet) with a code that never changes, its kind and whether the cashier must enter the transaction
reference; rename, reorder or switch one off. Cash is always on and there is one cash and one credit method.
**Customers** are the institutions that buy on credit (a clinic, an NGO, a company), each with a credit limit
(0: no credit). Find one by part of the name, code, TIN or phone; the counter can look them up. What a customer owes
comes from credit sales and payments (#93), never typed in.

### Payment references

Every payment that is not cash or customer credit carries the **transaction reference** that matches it to the bank
statement, the wallet's report or the card terminal's slip (#122, FR-FIN-2, FR-FIN-4): a telebirr or CBE Birr
transaction id, a bank transfer reference, a card slip number, a cheque number. A new card method needs its
reference unless finance switches that off; supplier payments need one for every method but cash. The counter also
takes **who paid** (a name or phone, optional) with such a payment, and the day close report lists it beside the
reference. Cash and credit take neither.

A reference is **taken once**: a sale payment, a refund or a supplier payment that gives one already used with the
same payment method is refused (`PAYMENT_REFERENCE_USED`, naming the earlier document), compared without case or
spacing, and a voided document keeps its references. The cashier checks the reference; when it really is another
payment (a bank that reissued a transfer, a customer paid twice on one transaction), a user with
`payments.reuse_reference` (the owner by default, added by migration 0040) approves taking it again at the terminal
with their PIN or password and a reason. The approval is recorded with the document and in the audit trail. Every
reference taken stands in one append-only register (`payment_reference`); references used more than once before
migration 0040 are kept as they were. Customer receivables (when they come) follow the same rule. Supplier payments and
expenses pay out of the same accounts, so they share one register per method (scope `paid:<method>`, migration 0041):
a cheque number or transfer id pays one creditor once.

### Sent twice, recorded once

A sale, a return, paying a dispensing order, a customer payment, a supplier payment, a supplier credit note and an
expense each carry an **idempotency key**: a UUID the form makes when it opens and sends again on every retry (#186,
CA-06). The server holds the key with a transaction lock, so two presses at once wait for each other. The same key
with the same request answers 200 with the document the first one made, and the drawer, balance or ledger moves once.
The same key with another request is refused (`IDEMPOTENCY_KEY_REUSED`, naming that document). A reference approval
is not part of the request, so a payment sent again with one is the same payment. Rows recorded before migration 0051
got a generated key; credit notes made by a supplier return get their own.

### Patients

**Patients** (Patients and prescriptions → Patients) are who prescriptions will be for (#109, FR-RX-1). Many have no
ID or phone, so only the full name, sex and date of birth are required; when only the age is known, type it and the
date of birth is estimated from it (shown with ≈), so the age stays right in later years. The ID document (Kebele ID,
national ID, passport, …) is optional, typed and numbered together, and one ID document belongs to one patient;
controlled medicines will require it. Each patient gets the next number of the P000001 series. Find one by part of the
name, number, phone or ID number, a page at a time; other screens pick one with `PatientPicker`.

Pharmacists, druggists and the owner register and correct patients (`patients.manage`, added by migration 0033); an
auditor reads them (`patients.view`); a cashier does not see them. Patients are deactivated, never deleted. The audit
trail records who registered or changed which patient and which fields, not the values: patient details are health
information, and the audit log has readers who may not see patient records.

**Allergies** (#160, CA-04) are recorded entry by entry, on the patient's page, once registered. A patient's
allergy status is *not recorded* (nobody asked yet), *no known allergies* (confirmed by a user, with the time) or
*has recorded allergies*. Each entry names the substance, either as a generic of the catalogue (*coded*) or in the
patient's words (*uncoded*), with its type, severity, source and the reaction, and who recorded it and when. Only a
coded entry can ever be checked against what is dispensed, and only for that exact generic. Ingredients, classes and
free text are never matched. An entry made in error is removed with the reason and stays on file; removing the last
one makes the status *not recorded* again, never *no known allergies*. Migration 0046 starts every patient as *not
recorded*. The free text from before stays visible as **earlier notes, never checked**, until someone records it as
entries and clears it; nothing is made from it automatically. The counter, the dispensing order, the prescription and
the dispensing history all show the same record. Recording, removing and confirming are audited without the
substance or reaction.

**The allergy check at verification** (#160, CA-04): whoever verifies a prescription, at the counter or on a
dispensing order, confirms the patient's allergy record as it stands (`allergyCheck.recordSeen`: its `changedAt`).
A patient whose allergies are *not recorded* is not verified at all: ask them and record what they say first. A
record that changed after it was confirmed is confirmed again. A medicine of a generic that a coded entry names is
named on the screen and in `ALLERGY_CHECK_REQUIRED`, and is verified only with an override: a reason from a short
list and a note. The rule is one function, in `packages/shared/src/allergyCheck.ts`, used by the server and the
screens. The check is kept, unchangeable, in `allergy_check` (migration 0047), with the sale or the dispensing order
it verified, and is shown on both. The audit event of the verification records the status, the number of warnings
and the override's reason, never the note or the substance. Each override is listed in the exceptions report
(*Allergy overrides*) under the pharmacist who verified. The reasons and the wording are to be signed off by the
pilot pharmacist.

**Reads are audited too** (#117, R10): opening a patient, one of their prescriptions or its photo, their
dispensing history or the list of their prescriptions records who read which patient and when; a list or search of
patients or prescriptions, and a register read with the patients named, records what was asked for (filters and
page), never the search text or the patients shown. No patient detail goes in the log. The same read by the same
person within 10 minutes is recorded once, so a screen that refreshes adds nothing. If the read cannot be recorded,
the record is not shown. When a patient asks who saw their record, type their number in the audit log's **Patient
number** filter: it lists every event about their record and their prescriptions, read or changed.

### Prescribers and health facilities

**Prescribers** and **health facilities** (Patients and prescriptions → Prescribers, Health facilities) are who writes
prescriptions and where (#110, FR-RX-2). A facility has a kind (hospital, health centre, clinic, health post) and a
town; its name is unique in its town. A prescriber has a profession, an optional licence number (one licence, one
prescriber; controlled medicines will require it, #112) and the facility they work at, chosen by search
(`FacilityPicker`). Find a prescriber by part of their name or licence number, or of their facility's name; the
prescription screens pick one with `PrescriberPicker`. Both follow the patients' permissions (`patients.manage` keeps
them, `patients.view` reads them) and are deactivated, never deleted. A prescriber keeps a facility that was
deactivated since; a new link needs an active one.

### Prescriptions

**Prescriptions** (Patients and prescriptions → Prescriptions) are the paper prescriptions the pharmacy received
(#111, FR-RX-3). Enter one with the patient, the prescriber (their facility is filled in and can be changed), the
date it was written and its kind. A **controlled-medicine** prescription needs the serial number of its special form
(used once, R4) and allows no refills; a controlled product cannot be put on an ordinary one. Each medicine is
prescribed as a generic (any brand may be given) or as a brand, with the quantity in base units, refills, dose,
frequency, duration, route and instructions. A prescription is numbered at the branch (`B01-RX-2026-000001`) and is
valid for *rx.validity_days* (30) or *rx.controlled_validity_days* (7) from its issue date; both are to be confirmed
by a pharmacist (#23). Its state is worked out: open, partly dispensed, dispensed, expired or cancelled.

On the prescription's page, **attach a photo or scan** of the paper (JPEG, PNG, WebP or PDF, up to 5 MB, 10 per
prescription; on a tablet the camera opens). The file is kept in the database with the prescription (ADR-0017), is
checked to be what it says it is, and is never cached by the browser. A prescription is **corrected** as a whole while
nothing was dispensed on it, and **cancelled** with a reason (once part was given, what is left is cancelled). The
**register** finds prescriptions by number, serial number, patient or prescriber, and by state and kind. Entering,
correcting and cancelling need `patients.manage`; `patients.view` reads them.

### Dispensing at the counter

A prescription (Rx) or controlled medicine is sold only by **dispensing a prescription** (#112, FR-RX-4, R3–R4). At the
counter, **F5** finds the prescription (open or partly dispensed) by its number, serial number, patient or prescriber;
the counter shows the patient, their **allergies**, the prescriber and what is left on each item. Each line rung up is
given from the item that prescribes its product (that brand, or any brand of the prescribed generic) while the item
has enough left, and the line says which; an Rx or controlled line with no item to give it from cannot be sold. One
sale dispenses one prescription; a prescription is dispensed over as many sales as it takes (partial fills and
refills), and what each item gave is counted in the sale's transaction, so two counters cannot together give more
than it allows.

A **pharmacist verifies** every sale that dispenses a prescription: the seller, when their qualification grants
`rx.dispense` (`rx.controlled` for a controlled medicine), or a pharmacist who types their username and PIN or
password at the counter (recorded as an approval of the sale). A druggist or a cashier granted the permission by a
role still cannot verify (ADR-0007). A **controlled medicine** is given only on a controlled-medicine prescription,
whose serial number is always there, with the prescriber's licence number and the patient's ID document on their
records (R4; decided on #109 until a pharmacist confirms the R4 fields, #23). The sale records the prescription, and
with it the patient, and who verified it. A **void** gives back what the sale dispensed; a **return** does not, since
what was dispensed was given. A prescription that dispensing ever started on is no longer corrected, only cancelled.

Prescriptions are found at the counter only by someone who may read them (`patients.view`, as the pharmacist and
technician roles do); a cashier rings up over-the-counter goods. A held sale keeps its lines but not the
prescription: find it again with F5 when the sale is recalled.

### Two-step counter

A branch whose setting *pos.counter_mode* is **two_step** (single_step by default; set per branch under Settings)
separates the work (#113, Phase 1 §5.3, ADR-0007). A technician or druggist **prepares a dispensing order** under
**Sales → Dispensing orders → Prepare an order**: the medicines rung up as at the counter, F5 for the prescription,
each line given from its item, and a note for whoever comes next ("waiting outside"). No shift is needed: no money is
taken. A **pharmacist verifies** it on the order's page, signed in as themselves (`rx.dispense`, `rx.controlled` for
a controlled medicine, by qualification as at the counter: no approval is recorded, the verifier is the signed-in
user), after checking the patient's allergies and what is left on each item, and may add a **counselling note**
(what the patient was told). The **cash desk** then takes payment at the counter: F5 finds the order to pay (scan or
type its number), its lines come as verified and cannot be changed, and the cashier enters only a sale discount and
the payment. Payment completes the sale in the same transaction that marks the order paid, so an order is paid once.

An order **reserves nothing**: stock and the prescription's balance are checked when it is prepared, again when it
is verified and again when it is paid, so two orders for the same prescription cannot together give more than it
allows. An order with no prescription (over-the-counter goods only) needs no verification and goes straight to the
cash desk. Orders are not edited: cancel one, with a reason, until it is paid, and prepare it again. In two-step
mode the counter still sells over-the-counter goods directly, but refuses to dispense a prescription
(`COUNTER_MODE`). The order list and its search show the patient only to whoever may read patient records
(`patients.view`). Orders prepared before a branch goes back to one step can still be verified and paid.

### Dispensing labels

Every medicine given against a prescription gets a **dispensing label** to stick on its pack (#115, FR-RX-6, Phase 1
§5.3): the pharmacy and branch, the patient, the date, the medicine with its strength and generic name, the quantity,
the dose, how often, for how long, the route, the directions, the storage condition, the batches given, the
prescription number and the pharmacist. Captions and directions are printed in **English and Amharic** on every
label, whatever the screen's language; the prescriber's own words are kept, and a common abbreviation (TID, BD,
Q8H, 1x3, PRN, HS, …) is explained in both languages beside it.

Open them with **Dispensing labels** on a sale's receipt or on a verified or paid dispensing order (`pos.sell`,
`rx.dispense` or `rx.controlled`: whoever hands the medicine over). Choose which labels to print and print; the
browser prints only those, one 80 × 50 mm label per page on a label printer. Labels are read from the sale or order
each time; only the prints are recorded. An order and the sale that paid it are one dispensing: the first print from
either is the original, and **every later print is a reprint**, recorded in the audit trail. Over-the-counter lines
get no label, an order must be verified first (its batches show once it is paid), and a voided sale or a cancelled
order has none (`LABELS_UNAVAILABLE`).

### Registers

**Clinical → Controlled drug register** (`rx.controlled`, or `reports.all`) is the register of controlled medicines
of the signed-in branch (#114, FR-RX-5, R4), printed on A4 with each product on pages of its own. It is the stock
ledger itself, read through the view `controlled_register_entry` (ADR-0016): for each controlled product, the
balance at the start of the period, every receipt and issue by batch and document (opening stock, receipts, sales,
voids, returns, adjustments, counts, disposals, returns to suppliers) with the running balance of the product and of
the batch, and the balance at the end. A dispensing shows the patient with their ID document, the prescriber and
their licence, the prescription's serial number and the pharmacist who verified it. Moves between the branch's own
locations (transfers, recalls, quarantine) change no balance and are not listed. The closing balance is what the
branch holds, by construction (a test checks it against `stock_balance`). Filter by period (this month to today by
default, at most 366 days, never past today) and by a controlled product found by keyword.

**Clinical → Prescription register** (`rx.dispense`, `rx.controlled` or `reports.all`) lists every sale that
dispensed a prescription, newest first: the prescription and its kind, the patient, the prescriber, the medicines
given and who verified it; a voided sale stays, marked. Filter by period, kind and product. A patient's **dispensing
history** opens from the patients list (`patients.view` or `patients.manage`). Patients appear in both registers only
to whoever may read patient records (`patients.view`); others see "Patient not shown".

### Cash drawers and shifts

A manager (who may *close the business day*) adds the branch's **Cash drawers**. Nobody sells without an open
shift: under **Sales → My shift** a cashier opens one on a drawer with the opening float. One shift at a time per
drawer and per person. During the shift, cash paid in (change from the bank) or out (a delivery fee) is recorded
with a reason. **Close the shift**: count the drawer note by note and coin by coin (200, 100, 50, 10, 5 and 1 birr,
then 50, 25, 10 and 5 santim). The count is blind: the cashier sees what the drawer should hold only once the
shift is closed. What it should hold is worked out from the shift's own records, never kept as a running total.
If the count differs by more than the setting *shift.variance_note_threshold* (0 by default: any difference), a
note is needed. A manager can close someone else's shift, and **Shifts** lists every shift's report.

**Day close** (Sales menu, for whoever may close the business day; finance and report readers can read it): the day's
report shows the sales, voids and returns, what each payment method took and gave back, every telebirr, bank and card
reference to check against the statements, and each shift's expected and counted cash. Choose another day to read an
earlier report, and print it on A4. Once every shift of the day is closed, **Close the business day** locks it, after a
confirmation. From then on nothing (sale, return, goods receipt, adjustment, supplier payment…) can be dated on that
day or an earlier one: whatever happens after the close, even the same evening, is dated the next day. A supplier
payment typed with a date in a closed day is refused. A close cannot be undone.

### Expenses

**Expenses** (Finance → Expenses, #127, FR-FIN-3) are the running costs the pharmacy pays: rent, salaries,
electricity and water, transport, repairs, licences. Each is in a **category**: a starter list comes with every
install, and finance adds, renames or switches categories off (both languages; the code never changes and a category is
never deleted). **Record an expense** (`finance.manage`): find the category by typing, then the payee, the amount
with the VAT the payee's invoice shows, how it was paid (cash, bank transfer, cheque or mobile money) and, for all
but cash, the cheque number or transaction id, which is taken once like every payment reference. It takes the next
`EXP` number and is dated today unless an earlier day still open is entered. Attach a photo or scan of the receipt.
An expense is never edited: **Void** it with a reason (not in a closed day) and record it again.

**Cash from the drawer**: cash paid out of the counter drawer (a water delivery, a taxi) is recorded *from the
drawer of my open shift*. It leaves that shift: the shift's expected cash and the day close count it, and the drawer
must hold it (`CASH_INSUFFICIENT`). A cashier with `expenses.record` (cashiers, pharmacists and the owner by default,
migration 0041) records only that, today, under **Sales → Record an expense**, and sees what they recorded. Voided
while the shift is still open, the cash goes back into it; once the shift is closed, its count stays as it was. Cash
paid from the safe has no shift. The list (finance and report readers) filters by period, category, status and
payee, number or reference, and totals what was spent in each category.

### Customer payments and receivables

A credit customer (a clinic, an NGO) pays back what it bought on credit with a **customer payment** (#128, FR-FIN-4):
a branch document numbered `CPY` (`B01-CPY-2026-000001`). **Take a customer payment** finds the customer by typing,
shows what they owe sale by sale, and takes the amount, the method (cash, mobile money, bank transfer, cheque or card;
never credit) with its transaction id or cheque number where the method needs one (taken once, like every payment
reference, #122), and who handed it over. A payment never exceeds what the customer owes (`PAYMENT_EXCEEDS_BALANCE`).
It goes to the customer's open credit sales, **the oldest first**, or to the sales finance chooses; what is left
over stays **on account** and is allocated later from the payment's page. The customer's statement shows payments and
voided payments beside sales, voids and returns, and the balance is always worked out from those documents
(ADR-0016). A sale voided after it was paid frees what was allocated to it, back on account.

**At the counter**, a seller (`pos.sell`) takes a payment today in their open shift; cash goes into the drawer, so the
shift's expected cash and the day close count it (*Customer payments in cash*). Finance (`finance.manage`) may also
date a payment on an earlier open day, or put cash into the drawer of its own open shift. The day close shows what
each method received from customers and lists the day's payments with their references. A payment is never changed:
finance **voids** it with a reason (not in a closed day); cash taken back out of a shift that is still open leaves the
drawer. Each payment has a printable **receipt** (58 or 80 mm, Amharic or English) with what it paid and what is
still owed.

Each customer has **payment terms** in days (30 by default, 0 to 365; customer form). A credit sale is due that many
days after its date. **Receivables** (Finance, `finance.manage` and report readers) shows what each customer owes
today, aged from each sale's due date: not yet due, 1–30, 31–60, 61–90 and over 90 days late, less what was paid and
not yet allocated. **Customer payments** lists the payments of a period by customer and status. Audit: payment
received, allocated and voided.

### Sales

A sale is completed in one step (`POST /api/v1/sales`), in the seller's open
shift. Each line is a sellable unit (tablet, strip…) at its current price, which includes any tax. Stock is taken
first-to-expire first from sellable locations, never from expired, recalled, blocked or quarantined stock, nor from
lots expiring within the setting *expiry.sale_block_days* (off by default). Someone with the FEFO-override permission
may take another lot (the opened strip), with a reason. Payment may be split across methods (cash, telebirr, bank…);
together they pay exactly the total, and methods that need a transaction reference get one. Cash records what the
customer handed over and the change; with the setting *pos.cash_rounding* the cash total is rounded, shown as a
rounding amount. The cash goes into the shift's expected cash. For a VAT-registered pharmacy, standard-rated lines
include VAT at the rate in force on the business date (**Tax settings**; 15 % by default, to be confirmed by the tax
adviser), by the product's tax category on that date; exempt and zero-rated ones carry none. Prescription and controlled medicines are not sold this way (M5).
A sale is never changed; voids and returns come with #92.

The **Counter** page (Sales menu, permission to sell) is built for the keyboard and a barcode scanner. Scanning a
barcode adds the product in the unit printed on it; a typed code or name finds the product (Enter takes the only
match). Each line shows the price, the stock that can still be sold once the cart is taken, the nearest expiry of
that stock and an Rx or Controlled badge. Keys: **F2** find, **F3** quantity of the last line, **F4** its unit,
**F8** pay (the cash given), **Enter** completes. One cash payment of the whole total is ready by default; add
telebirr, a bank transfer or a card with its button to split the payment. Selling needs an open shift (My shift).

Discounts: **F6** goes to the last line's discount and **F7** to the discount on the whole sale. Type `5%` for a
percentage or `10` for an amount in birr. A sale discount is spread over the lines in proportion to their amounts,
so each line keeps its own tax. Each role has a discount limit in percent (Roles page; owner: none, pharmacist 10 %,
technician and cashier 5 %, new roles 0). A discount above the seller's limit on any line shows **Approval of the
discount**: someone whose own limit covers it types their username and PIN or password and why; nobody approves
their own. A discount that takes a line below what its stock cost is refused unless the setting
*pos.allow_below_cost* is on. The sale and the audit trail keep the discount and who approved it.

Receipts: after a sale, **F9** (or *Print the receipt*) opens its receipt and prints it at once through the browser's
print dialog. Choose the thermal printer there; its roll paper (58 mm or 80 mm) should match the setting
*pos.receipt_width* (80 by default, per branch). The receipt is in the language of printed documents
(*ui.default_language*), and the page lets you switch width and language. It shows the pharmacy, branch, TIN, the
sale number with its barcode (for returns), the lines with discounts, total, VAT included, payments, change and who
served. Until fiscal receipts are set up (ADR-0013) every receipt says *Internal receipt: not a tax receipt*.
Printing a receipt again prints **COPY** on it and is recorded in the audit trail.

Held sales: **F10** (or *Hold*) parks the sale on the counter with an optional note ("the man in the blue cap") and
frees the counter for the next customer. **F1** (or *Held sales*) lists the branch's held sales, found by the note, who
held it or a product; anyone who may sell can recall one onto an empty counter. A held sale reserves no stock and keeps
no price: when it is recalled, the counter reads each product again, leaves out any that no longer sells and shows
today's prices. Held sales older than *pos.held_sale_days* (1 by default, per branch) are marked *Old* and can be
removed together; removing a held sale is recorded in the audit trail.

Credit sales: an active credit customer (Finance › Customers) may buy on account up to their credit limit. At the
counter, add *Customer credit* to the payment, type part of the customer's name, code, TIN or phone and pick them; the
counter shows what they owe and what is left. The rest can be paid in cash or another method. The limit is checked
again when the sale is completed, so two counters cannot together go past it. What a customer owes is worked out from
their credit sales, voids and returns refunded to credit, and their payments, never kept as a separate figure.
**Statement** on the customer list (finance and report readers) shows a period's sales, voids, returns and payments
with the running balance. Payments are taken as *Customer payments and receivables* describes.

Returns and voids (*Sales → Returns and voids*, with *pos.void* or *pos.return*): find the sale by the number on its
receipt, typed or scanned from its barcode. **Void** a sale while the shift it was made in is still open, with a
reason: all of its stock goes back where it came from and its cash comes out of that drawer. Above
*pos.void_approval_above* (off by default, per branch) a second person who may void sales approves with their PIN or
password. Once the shift is closed, or after a return, take it back as a **return** instead: choose how many of each
line come back (at most what is left of it), why, and how the money goes back (cash comes out of your own open shift;
a method with a reference needs one). Returned stock goes to Quarantine; a pharmacist may tick sealed, in-date packs
to put them back on the shelf. Each line refunds its share of what it was sold for, discounts included. A voided
sale's receipt prints *VOIDED*.



**Purchase history** (purchasing, finance, and anyone with `costs.view`) lists every posted receipt line of the
branch, newest first: supplier, product, quantity, invoiced cost and the cost of one base unit (with the bonus spread
over it when it dilutes the cost). Filter by supplier and period; click a supplier or product in a line to see only
theirs. On a product page, **Purchases** shows the last cost per base unit, its lowest and highest over the last 12
paid receipts, and the trend with the change from each receipt to the next.

Markup caps are now checked against the latest cost: the newest lot bought at a cost (receipt or opening stock) at
any branch, since prices are the organization's. Those who may see costs also see that cost and the markup of each
current price on the product page. **Price review** (`prices.change`) lists products whose latest cost arrived after
their prices were last set, and no longer fits them: the cost moved by `pricing.review_cost_change_percent` (5 %) or
more either way, a unit sells below cost or above the category's maximum, or a sellable unit has no price. Set a new
price on the product page, or **Keep prices**: either takes the product off the list until its next cost.

### Late entry of paper sales

While the server is down, the counters sell on paper slips (#164, CA-18). Afterwards a user with `sales.late_entry`
(Owner and Pharmacist by default) enters each slip with `POST /api/v1/sales/late-entries`: the lines and payments as
for any sale, plus `lateEntry.occurredAt`, when it really happened, and `lateEntry.paperSlip`, the slip's number. The
sale goes into the enterer's open shift, whose drawer takes the slip's cash, at today's prices. It is dated on the day
it happened, or on the first open day after it when that day is closed, and keeps its real time. A time in the
future, or more than `pos.late_entry_days` (7) days back, is refused (`LATE_ENTRY_TIME`), and so is a slip already
entered at the branch, compared without case or spacing (`PAPER_SLIP_ENTERED`). A late entry dispenses no
prescription. It is flagged on the sale (`lateEntry`), in its `sale.completed` audit event, in the day report
(`lateEntries`) and in the exceptions report (`lateEntry`). **Late entry of paper sales** (`/late-entries`) is the
counter for it: the slip's number, and the date and time written on it, with no held sales, prescription or
dispensing order. **Paper sale slips** (`/paper-slips`, also for `pos.sell`) prints the blank slips, numbered from a
first number or blank. The procedure is `docs/paper-fallback.md`.

### Report periods, exports and cross-checks

Every report follows the same rules (#140, FR-RPT-2 to FR-RPT-7). A report over a period takes it from the shared
period choice (`components/ReportPeriod.tsx`). A report *as at a day* takes a day in either calendar.

Each report has the same three ways out (`components/ReportActions.tsx`):
- **Excel**, with figures written as numbers;
- **CSV**, in UTF-8 with a byte-order mark;
- **Print**: its print layout hides the filters and buttons, and *Save as PDF* in the print dialogue makes the PDF.
  PDFs are not made on the server, so the API stays small and printing works offline on the LAN.

An export holds every row the report finds, not only the page on screen. Each report is checked against the ledger or
the documents in the API tests:

| Report | Period | Checked against |
| --- | --- | --- |
| Stock valuation | as at the close of a day | the ledger, rebuilt for any past day |
| Near expiry | the thresholds, a calendar month, or any period (lots expiring in it) | the ledger's balance of each lot at each location |
| Disposals | a period of disposal dates, with what they took out in all | the ledger's disposal movements |
| Purchase history | a period: this month, or this fiscal year when opened on one product or supplier | the ledger's receipt movements |
| Purchases by supplier or product | any period of posting dates | purchase history's total, the ledger's receipt and supplier-return movements, and the returns' values |
| Payables ageing | as at a day | invoices less posted payments and credit notes |
| Receivables ageing | as at a day | each customer's statement |
| Controlled drug register | a period up to today, kept in the address | the ledger's movements of each controlled product: opening, in and out, closing |
| Prescription register | a period up to today, kept in the address | the ledger's issue of each dispensing sale |
| Patient dispensing history | the whole history (no period) | the same records as the prescription register |
| Tax summary | any period, every branch: by day up to 62 days, else by Ethiopian month | the sales report's net sales, and the month's figures |
| Batch trace, forward | the batch's whole life at this branch (no period) | the ledger's sale, void and return movements of the batch |
| Batch trace, backward | one sale | the sale's ledger movements, lot by lot |

Ageing on another day ages what is owed now on that day: it moves invoices and sales between buckets. It does not
rebuild past balances.

A register is read up to today, so a month or year that runs on is cut at today. Its export is what the register
shows: patients' names only for a reader with `patients.view`. Exporting the prescription register or a patient's
history reads every page, and each page read is audited like a page on screen (#117). A tax summary range is at most
366 days; a month or fiscal year is still read as such, so its rows are the month's days or the year's months.

**Purchases by supplier or product** (Purchasing menu, `/purchase-summary`, API `GET /purchase-summary`; read
with `purchasing.manage`, `finance.manage` or `costs.view`) sums a period's posted goods receipts at this branch.
Each supplier or product shows:

- the receipts and the base units paid for and received free;
- what was bought, before VAT;
- what went back to suppliers in the same period, at cost;
- the net.

The largest net comes first. Each row opens its lines in the purchase history for the same days. A receipt with several
products counts once in the totals, so the totals are the same either way.

**Batch trace** (#140, FR-BAT-5) goes both ways, for `batches.block`, `inventory.adjust`, `reports.stock` and
`reports.all`:

- **Forward**, *Sales of this batch* on the batch page (`/batches/:id/sales`, API `GET /batches/{id}/sales`): every
  sale at this branch that took the batch, newest first, with what came back by a void or a return, and what is still
  with customers. It shows the credit customer and phone for a recall call. The patient and their phone show only for
  a reader with `patients.view` or `patients.manage`, and such a read is audited as `batch.patients_viewed`.
- **Backward**, *Trace batches* on the receipt (`/sales/:id/trace`, API `GET /sales/{id}/trace`): the batches each
  line took, the document that brought each lot in, and every goods receipt of the batch at this branch with its
  supplier and invoice. A lot from opening stock or a customer return still leads to the batch's suppliers.

### Sales report

**Sales report** (Sales menu, #135, FR-RPT-1; `reports.all` and `finance.manage`, and a seller with `pos.sell` for
their own sales) shows what was sold in a day, a Gregorian or Ethiopian month, an Ethiopian fiscal year or any range,
for this branch or all branches. The rows are by **day, shift, seller, product or category**. Each row shows:

- sales after discounts and the discounts given;
- returns and net sales;
- VAT, under the VAT regime;
- the number of sales and returns.

The totals add cash rounding, so they equal the P&L's net sales. A sale in several rows (several products) counts
once in the total. A **voided sale** is in no row and is counted apart. Returns count on the day they were taken back,
by the user who took them.

**Takings by payment method** come with every grouping. They are counted as the day close counts them: the payments
of the period's sales, less those of the voids and the refunds dated in it. Credit customers paying back (#128) are
money in but not sales, so they are shown apart. Each row opens the sales and returns behind it, linked to each
receipt. The report exports to **CSV** (UTF-8, readable by Excel and accounting tools) and **Excel**, and prints;
*Save as PDF* in the print dialogue gives a PDF.

Every report takes its period from one shared component (`components/ReportPeriod.tsx`): a day, a month in either
calendar, a fiscal year from Hamle 1, or a range of up to two years.

### Stock transfers

**Stock transfers → New transfer** (`inventory.adjust`) moves stock between the locations of the branch: from the
store to the dispensary shelves, into quarantine, or back. Choose the source and destination, then scan or search for
each product, choose one of its lots at the source (first to expire first) and the quantity in any of its units. The
draft moves nothing; **Post the transfer** moves it at once, each lot at its own cost. Saving and posting both refuse
more than the source holds, and expired, blocked or recalled stock going to a sales location. Taking stock out of
quarantine is a release decision: it also needs `batches.block` (pharmacists have it). A draft can be changed or
cancelled with a reason; a posted transfer never changes, so a mistake is corrected by a transfer back. Those with
`reports.stock` can read transfers.

### Batches and recalls

**Batches** (`batches.block`, `inventory.adjust` or `reports.stock`) lists every batch with what the branch holds of
it; search by batch number or product. A batch's page is its trace: its status history, where it came from (each lot
and the receipt and supplier, or opening stock, that brought it in), where it is now, and every movement with its
document. With `batches.block` (pharmacists) you can **Block the batch** with a reason and an optional reference: it
stays where it is, but none of it can be sold and it can be moved only into Quarantine until it is unblocked.

**Recalls → Enter a recall** (`batches.block`): choose the product, tick the recalled batch numbers, and give the
recall's reference (from EFDA or the manufacturer) and reason. Every batch with those numbers is recalled at once, for
good, and the branch's stock of them moves to Quarantine. From Quarantine, recalled, blocked and expired stock leaves
only by a return to the supplier or a disposal (#68).

A batch number or expiry mistyped on a posted goods receipt or opening stock is put right by a **batch correction**
(#167, CA-19) with `POST /api/v1/batch-corrections` (`batches.correct`, Owner and Pharmacist by default): the lot, the
batch number and expiry as printed on the packs, and a reason. Nothing posted is changed. What is left of the lot, at
every location, moves into a new lot of the corrected batch (`batch_correction` movements, numbered BCR), at the same
unit cost, from the same receipt and supplier, received at the same time; the new lot keeps the mistyped one as its
origin (`lot.origin_lot_id`). FEFO, the expiry report and returns to the supplier (credited on the original receipt)
then go by the corrected batch. Sales already made stay on the mistyped batch, and the forward trace links the two
batches both ways (`linkedBatches`, and each sale's `batchNos`), so a recall of either finds every sale. In the
controlled register a correction is an entry out of one batch and into the other, counted as neither received nor
issued. Each correction is audited (`batch.corrected`) and listed in the exceptions report (`batchCorrection`). A lot
found in a count or given back by a customer, a recalled batch, or a lot with nothing left is refused
(`BATCH_NOT_CORRECTABLE`). A customer return of something sold under the mistyped batch goes back to the mistyped lot,
which can then be corrected again. On a batch's page, **Correct batch or expiry** on a lot's row (`batches.correct`)
takes the batch number and expiry from the packs and a reason, and opens the correction (`/batch-corrections/:id`).
The sales trace names a linked batch and the batch each sale went out under. The procedure is
`docs/batch-correction.md`.

### Stock adjustments

**Stock adjustments → New adjustment** (`inventory.adjust`) records stock that was damaged, broken, lost or found, or
a correction of a recording mistake, with a note. Choose the reason, then each product's lot and location (as the
branch holds them) and the quantity; found stock of a batch the branch has no lot of is entered with its batch number
and expiry and becomes a new lot, valued at the last cost paid for the product. The adjustment is posted at once and
never changed: a mistake is put right by another adjustment. Expired, recalled, blocked or quarantined stock is not
taken out this way (it leaves by a disposal or a supplier return), and such stock found goes only into Quarantine.

An adjustment worth more at cost than the user's limit needs a second person: the screen asks for an approver, who
types their own username and PIN or password (`inventory.adjust_approve`; nobody approves their own). Each role's
limit is set under **Roles** (empty for no limit); a user's limit is the highest of their roles that may adjust.
Defaults: Owner no limit, Pharmacist 1,000 birr, Inventory manager 5,000 birr; a new role starts at 0.

### Stock counts

**Stock counts → New count** (`inventory.adjust`) starts a count of one location or the whole branch, for every
product, a category or chosen products; a count of everything everywhere is a full count, anything narrower a cycle
count. It lists every lot the branch holds in that scope; two unfinished counts never cover the same lot at the same
location. On the counting sheet, search for a product, code or batch number and enter what you find in any unit of
the product (0 where there is none), then save; a lot found that the sheet does not list is added as you count it.
Counting is blind: nobody sees what the system expects until counting is finished. Selling can go on meanwhile.

**Finish counting** sends the count for review once every lot is counted. A reviewer (`inventory.adjust_approve`)
who neither started nor counted it sees what the ledger held and each difference (at cost with `costs.view`), and
either sends it back for a recount with a reason, or posts it: the ledger is put right at the cost of each lot. An
unfinished count can be cancelled with a reason; one under review only by a reviewer.

A count that holds **controlled medicines** is posted only once a pharmacist (`rx.controlled`) who neither started
nor counted it has signed them off (#114, R4: `CONTROLLED_SIGN_OFF_REQUIRED` until then). Under review, the count
page shows how many controlled lines it has and how many differ from the ledger; *Only controlled medicines* narrows
the sheet to them. Signing off needs a note when one differs (why: broken, wrongly dispensed, …), and the note is the
reason the controlled drug register shows for the count. Sending the count back for a recount undoes the sign-off.

### Expiry

**Near expiry** lists the stock that expires within the thresholds of the setting `expiry.near_expiry_days`
(180, 90 and 30 days at first), nearest first, with what it is worth at cost (`costs.view`) and what can still be
done: return it to the supplier within the shortest threshold, transfer or promote it in between, promote it
within the longest. **Expiry calendar** shows the stock by the month it expires; open a month to see its lots.

Expired stock can never be sold, whether or not anything else has run. Once a day per branch, shortly after
midnight (and when the API starts, if that day was missed), the API moves expired stock to Quarantine with a
numbered expiry run (`EXQ`) and puts an alert on the home page; lots that have come within the shortest threshold
raise another. Whoever adjusts stock or decides on quarantine acknowledges alerts once they have seen to them.

### Disposals and returns to suppliers

Stock that can never be sold (expired, recalled, blocked or held) waits in Quarantine. It leaves only in one of two
ways, both posted at once and never changed:

- **Supplier returns** (`purchasing.manage`): choose the supplier, then the lots they delivered, a reason and their
  reference (RMA). With *Ask the supplier for a credit note* ticked, a credit note is raised against the goods
  receipt's invoice for the goods at cost plus their VAT, up to what is still unpaid on it; whatever is left is shown
  on the return as still owed. Print the return to go with the goods.
- **Disposals** (`inventory.dispose`): the lots destroyed, the method, the day, at least two witnesses and the
  authority's reference. Print the record for the witnesses to sign.

Stock in the store or the dispensary is moved to Quarantine first (a stock transfer). The near-expiry page links to
both from its *Expired, still held* section.

### Low stock

Once a day (with the expiry run) the system checks each branch for products whose usable stock is at or below
their reorder level (set on the product's *Stock levels*). Usable stock is what the branch holds anywhere but
Quarantine, not expired, blocked or recalled, the same figure **Add what needs reordering** uses. When products have
fallen to their level since the last check, the home page shows a low-stock alert with **Order what is low**, which
opens a new purchase order. Products that stay low do not alert again every day; they alert again after they have
been restocked and fall again. Buyers, and those who act on stock, can acknowledge it.

### Stock valuation

**Stock valuation** (`costs.view`) shows what the branch's stock is worth at the cost of each lot, now or at the
close of any past day: choose the day, then show it by product, lot, location or category, for one location or
category if needed. A past day is rebuilt from the stock ledger, so month-end figures can be produced afterwards.
*Export to Excel* saves the same table, with quantities and values as numbers and a total row. The choices are in
the page's address, so a valuation can be bookmarked.

### Stock movements and slow-moving stock

Both reports (Inventory menu, #137, FR-RPT-2; `reports.stock`, `reports.all` or `inventory.adjust`) read the stock
ledger, and nothing is stored. They use the shared period choice (a day, a month in either calendar, an Ethiopian
fiscal year or a range), for this branch or all branches, and export to Excel and CSV and print. Costs and values
show only with `costs.view`.

- **Stock movement history:** find a product to see every movement in the period:
  - each row has the date, the document (linked to it: receipt, sale, void, transfer, adjustment, count, disposal and
    so on), the location, the batch, the quantity in or out and the running balance, with the lot's cost and value
    for `costs.view`;
  - it starts from the balance before the period, and for a period ending today the balance at the end is the stock
    on hand (a test checks);
  - a batch number narrows the history to that lot, and the product and lot are in the page's address.
- **Slow-moving stock:** the products held at the close of the period (today at the latest) that have had no sale
  for N days, or whose sales in the period are less than a share of what is held:
  - N is the setting `reports.slow_stock_days` (90 by default) and can be changed for one report; the share is
    `reports.slow_stock_sales_share` (25 % by default, or off);
  - a product that never sold counts its days from when stock of it first came in;
  - each row shows the quantity and its value at cost, the last sale, the days of cover at the period's rate of
    sale, and the nearest expiry. Rows come nearest expiry first, so stock that will expire unsold is seen first;
  - its values are those of the stock valuation for the same lots (a test checks), and each product opens its
    movement history.

### FEFO

Stock sold at the counter comes from the lot that expires first, among lots that may be sold: at a sellable
location, not expired, blocked, recalled or in Quarantine. A sale of more than one lot holds is split across lots.
Someone with the permission to *sell from another lot than FEFO picks* may take another sellable lot instead (the
opened strip, the pack the customer holds), with a reason; the audit log records it. Expired, recalled, blocked or
quarantined stock is never sold; it leaves only by a return to the supplier or a disposal, from Quarantine. The sale
screen comes in M4.

## 4. Run

```bash
npm run dev:api      # API on http://localhost:3000 (try /api/v1/health)
npm run dev:web      # web on http://localhost:5173, forwards /api to the API
```

Open http://localhost:5173 and sign in as the administrator with the one-time password; the app then asks for a
new password. The language buttons switch between Amharic and English (saved for your user); dates are shown in
the Ethiopian calendar unless the user chose the Gregorian one. After 5 minutes without activity (setting
`security.idle_lock_minutes`) the terminal locks: unlock it with a PIN, or sign in with a password again.

## 5. Check before a pull request

The same checks CI runs:

```bash
npm run lint
npm run typecheck
npm test             # shared and API tests; needs the database running
npm run test:web
npm run build
```

### E2E journeys on the production images

The journeys (`e2e/`) drive Chromium against the same images a pharmacy server runs, through Caddy on
https://localhost (ports 80 and 443; the development database on 5433 is not touched). They need a fresh
installation, so start from empty volumes. They run in file order and build on each other: the first sets up
the installation and its administrator, the next ones sign in with them.
Journey 03 checks the core screens' accessibility in both languages, and journeys 02 and 04 count the steps of the
everyday tasks; both are recorded in [accessibility.md](accessibility.md).
After the journeys, CI runs the ZAP baseline scan (`e2e/zap-scan.sh`), and the counter load test runs on demand
(`npm run test:load`); both are described in [performance.md](performance.md).

```bash
copy deploy\.env.example deploy\.env        # once; macOS/Linux: cp deploy/.env.example deploy/.env
npx playwright install chromium             # once
docker compose -f deploy/compose.yml --env-file deploy/.env down -v
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build --wait
npm run test:e2e
```

A failed run keeps screenshots and traces in `test-results/` (open a trace with `npx playwright show-trace <file>`).
Journey 05 is the V1 acceptance journey ([acceptance-test.md](acceptance-test.md)). With `MANUAL_SCREENSHOTS` set to a
folder, it also saves a screenshot of each step and of every page in the menu; the [user manual](user-manual.md)
uses a selection of them (`docs/user-manual/`), reduced to 128 colours. Make them again after a screen changes. Take
a backup first ([backup.md](backup.md)), so the system status page shows a healthy server.
Open the stack yourself at https://localhost (the browser warns about Caddy's own certificate; continue).

`npm test` drops and recreates its own database (`pms_test`, or the database in `TEST_DATABASE_URL`, whose name must
end in `_test`), migrates it as the owner, and runs the tests as `pms_api`. Your development data is never touched.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Cannot find package '...'` after `git pull` | A pull added a package: run `npm install`. |
| `npm run setup` says `ENOENT: no such file` | It reads the path from the project folder: give the full path, in quotes. |
| `relation "role" does not exist`, or the session has no `permissions` after `git pull` | A pull added a migration: run `npm run migrate`. Your existing administrator gets the Administrator role. |
| `audit_event is append-only: UPDATE refused` | Intended: audit events are never changed or deleted, by anyone. |
| `audit:verify` says the chain is BROKEN | Someone changed the database directly. Keep the output, do not repair it, and tell whoever is responsible for the server. |
| `stock_movement rows are never changed or deleted` | Intended: the stock ledger is append-only; post a correcting document. |
| `ledger:check` lists differences | Someone changed `stock_balance` directly. Keep the output, do not repair it, and tell whoever is responsible for the server. |
| `FORBIDDEN` with `details.permission` | The signed-in user's roles lack that permission; an administrator changes them (Administration → Users → the user). |
| The web app shows "The server cannot be reached" | The API is not running: `npm run dev:api` in a second terminal. |
| Amharic text shows as boxes | The browser is using a cached page from before the font was added: reload with Ctrl+F5. |
| "Switch user" is greyed out | The signed-in user has no PIN yet; set one with `POST /api/v1/auth/pin`. |
| `test:e2e` says "the E2E journeys need a fresh installation" | Run the `down -v` and `up` commands above, then the journeys again. |
| `docker compose up --wait` fails, `migrate` exited 1 | `docker compose -f deploy/compose.yml --env-file deploy/.env logs migrate` shows why; often a password in `deploy/.env` with characters other than letters and digits. |
| `ECONNREFUSED ... 5433` | The database is not running: `docker compose up -d postgres`. |
| `password authentication failed for user "pms_api"` | Run `npm run db:app-role` (after `npm run migrate`). |
| `role "pms_app" does not exist` | Run `npm run migrate` before `npm run db:app-role`. |
| API stops with "must connect as its own least-privilege user" | `DATABASE_URL` points at the owner; use the `pms_api` line from `.env.example`. |
| Port 5433 is in use | Another PostgreSQL is running; stop it or change the port in `docker-compose.yml` and `.env`. |
| API stops with "The API cannot start; fix these settings" | A setting in `.env` is missing or wrong; the message lists each one. |
| Start the database from scratch | `docker compose down -v` (deletes the development data), then step 3 again. |

## Claude Code on the web

`.claude/hooks/session-start.sh` prepares a cloud session automatically: Node 24, npm 11, dependencies, and
PostgreSQL 18 on `localhost:5433` with migrations applied and `pms_api` created (`DATABASE_URL` and
`MIGRATION_DATABASE_URL` are exported). It does nothing on local machines.
