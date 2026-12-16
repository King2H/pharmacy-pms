# Pharmacy PMS: guidance for Claude Code

Ethiopian Pharmacy Management System. Monorepo (npm workspaces, from M0): `apps/api` (Node 24, TypeScript strict,
Express 5, PostgreSQL 18, Kysely, node-pg-migrate), `apps/web` (React 19, Vite), `packages/shared` (zod contracts,
Money, Quantity, EthiopianDate).

The approved requirements and architecture are in `docs/phase1-requirements-and-architecture.md`, and the decisions in
`docs/adr/`. They take precedence over this summary.

## Commands

Run from the repository root with Node 24 (`.nvmrc`). The API and its tests need PostgreSQL and a `.env` (copy
`.env.example`). Setup guide: `docs/development.md`. In Claude Code on the web, `.claude/hooks/session-start.sh` prepares
all of this at session start (Node 24, dependencies, PostgreSQL 18 on `localhost:5433`, migrations, the API's user).

```bash
npm install          # install all workspaces
docker compose up -d postgres   # PostgreSQL 18 only (host port 5433)
npm run migrate      # apply migrations, as the owner (MIGRATION_DATABASE_URL)
npm run db:app-role  # create the API's user (DATABASE_URL) as a member of pms_app, after migrating
npm run setup -- f.json  # set up a fresh installation: organization, first branch, default locations (docs/setup.example.json)
npm run create-admin -- admin "Full Name"  # the first user (Administrator role), after setup; prints a one-time password
npm run db:reference-data  # load 15,000 generated products into an EMPTY catalogue, to try search at pharmacy scale (`-- 5000` for another count)
npm run audit:verify # check the audit hash chain (exits 1 and names the first broken event)
npm run ledger:check # every stock balance must equal the sum of its movements (exits 1 and lists the differences)
npm run db:types     # regenerate Kysely types after a migration (CI checks them)
npm run openapi      # regenerate docs/api/openapi.json after changing a contract or an operation (a test checks)
npm run dev:api      # API on :3000 (GET /api/v1/health)
npm run dev:web      # web on :5173, proxies /api to the API
npm run lint         # ESLint for api, web, shared
npm run typecheck    # tsc for shared, api, web
npm test             # shared unit tests and API tests (own pms_test database, recreated each run)
npm run test:web     # web component tests (jsdom)
npm run build        # API bundle and CLI tools (apps/api/dist) and web build (apps/web/dist)
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build --wait   # the production stack on https://localhost
npm run test:e2e     # E2E journeys on that stack (needs a fresh installation: `down -v` first)
```

CI (`.github/workflows/ci.yml`) runs the same checks on every pull request to `main`: *Lint, typecheck, audit*,
*Web tests and build*, *API tests (PostgreSQL 18)*, *E2E journeys (production images)*. All are required before
merging. Run them locally first.

## Collaboration rules (the repository owner decides; follow these exactly)

The owner (King2H) owns the architecture, project decisions, code review and release management. Claude is the implementer.

- **Never commit or push unless the owner explicitly asks** in the current conversation.
- **Commit identity:** commits are authored as `King2H`. Before every commit, check `git config user.name` and
  `git config user.email`. If they show anything else, stop and ask. Never change the identity without permission.
- **No AI attribution in Git history:** no `Co-Authored-By` trailers and no session links in commit messages.
  No attribution footers in PR descriptions.
- **Never rewrite history** on `main` (no rebase, amend or force-push) without explicit permission.
- Feature PRs into `main` are merged by the owner (squash and merge). Keep each PR small and tied to one issue.
- Do not move to the next milestone before the owner has reviewed and approved the current one.

## API module layout (ADR-0001)

Each module lives in `apps/api/src/modules/<module>/`; `modules/system` is the reference:

| File | Does | Never |
|---|---|---|
| `<m>.routes.ts` | Addresses, middleware (`validate(schemas)`), controller | Logic |
| `<m>.controller.ts` | Request → `valid(req, schemas)` → service → `res.json` | Business rules, SQL |
| `<m>.service.ts` | One function per use case; opens transactions with `withTransaction` | Touch `req`/`res` |
| `<m>.policy.ts` | Pure domain rules, unit-tested | I/O of any kind |
| `<m>.repository.ts` | The only SQL (Kysely), taking a `Queryable` first | Business rules |

- Module boundaries (ADR-0014): `catalogue` owns what a product is, `pricing` what it sells for, `inventory` what a
  branch holds and needs. Dependencies point one way: another module reads catalogue data through catalogue's
  public interface; catalogue never imports pricing or inventory.
- Public interfaces (ADR-0015): other modules, the app shell and scripts import a module only from its `index.ts`
  (ESLint `boundaries/public-interface`; tests may reach inside). Allowed dependencies between modules are declared in
  `apps/api/src/tests/architecture.test.ts` and `apps/web/src/app/architecture.test.ts`, which fail on a new one or a
  cycle. A downstream feature adds to an upstream page through a slot filled in `apps/web/src/app` (`productSections.tsx`).
- Imports (G31; products #42 `catalogue/productImport.*`, suppliers #50 `suppliers/supplierImport.*`): the browser
  reads the file (CSV in `@pms/shared`, Excel in `apps/web/src/lib/xlsx.ts`) into rows of text; the API checks them in
  a pure `*Import.policy.ts` (dry run, writes nothing) and imports all or none in one transaction. What every import
  shares is in `packages/shared/src/imports.ts` (`readImportTable`, `importSummary`, limits) and the web's
  `components/imports/` (`ImportWizard`, templates); a new import names its columns, rules and issue codes and
  configures those. A row is checked with the field rules of the entity's own contract, so a file obeys the same
  rules as the form. New generics and manufacturers are created only if the request names them. Import routes read
  bodies up to 16 MB, after the session check (`lib/limits.ts`); others 1 MB.
- Suppliers (#50, `modules/suppliers`): master data for purchasing, receiving and payables, upstream of them.
  Purchasing and finance read them (TIN and payment terms are commercial data); `purchasing.manage` changes them.
  Code, name (any letter case) and TIN are unique; deactivated, never deleted.
- Stock ledger (#51, ADR-0004, `modules/inventory`): `batch` (product + batch number + expiry; a month expiry is the
  last day of the month), `lot` (one arrival at a branch at one cost per base unit), `stock_movement` (append-only)
  and `stock_balance`, which only the trigger on `stock_movement` writes (the API's role may only read it).
  Documents that move stock post through the inventory port (`receiveStock`, `postMovements` in its `index.ts`),
  inside their own transaction; going below zero fails the whole document with `INSUFFICIENT_STOCK`. Opening stock
  (`OPN`, `inventory.adjust`) is an import posted as one document. Stock on hand is open to every signed-in user;
  lot costs only with `costs.view`. Each new stock table goes into `resetBusinessData` (`tests/fixtures.ts`).
- Purchase orders (#52, `modules/purchasing`): per branch and supplier, in purchase units; numbered `PO` when
  created. The allowed actions per status are the pure `purchaseOrder.policy.ts`; a trigger keeps lines fixed once the
  order leaves draft, except `received_base_qty`, which goods receipts update. Reorder suggestions read
  inventory's `findReorderCandidates`. Purchasing depends on catalogue, inventory, numbering, organization, payables,
  pricing, settings and suppliers; none of them depends on it.
- Goods receipts (#53, `modules/purchasing`, `GRN`): a draft is saved with only its references checked; what posting
  checks (expired lines, invoice, short expiry, cost change, selling price below cost, more than ordered) is the pure
  `checkReceipt` in `goodsReceipt.policy.ts`, returned as `issues` on every draft. Errors stop posting
  (`GOODS_RECEIPT_NOT_VALID`); warnings need `confirmWarnings` (`GOODS_RECEIPT_WARNINGS`). Posting is one transaction
  through inventory's `receiveStock`: a lot per line (bonus dilutes the cost unless `purchasing.bonus_dilutes_cost` is
  off, then the bonus is a second lot at no cost), the order's paid units and status, audit. A posted or cancelled
  receipt never changes (trigger); a supplier's invoice number is received once (unique index).
- Supplier payables (#54, `modules/payables`, `SPY` payments, `SCN` credit notes): posting a goods receipt records its
  supplier invoice through payables' port (`recordSupplierInvoice`, in the posting transaction): the receipt total plus
  the VAT on the supplier's invoice, due after the supplier's payment terms. Payments settle invoices through
  allocations (withholding per `payables.withholding_*`, worked out by `withholdingOn` in `@pms/shared` for the API
  and the form alike); credit notes lower one invoice. An invoice's open balance is derived, never stored; documents
  that settle an invoice lock it first. Invoices never change (trigger); payments and credit notes are only voided.
  Purchasing depends on payables, never the reverse.
- Purchase history and costs (#55): purchasing reads posted receipt lines (`/purchase-history`,
  `/products/:id/purchase-costs`; purchasing, finance or `costs.view`); a line's cost per base unit is its paid
  lot's (bonus spread over it unless it was kept apart). Pricing's cost port (`modules/pricing/costs.ts`) reads the
  newest lot bought at a cost at any branch through inventory's `findLatestCosts`, so markup caps are checked against
  real costs. Price review (`/price-reviews`, `prices.change`): a product whose latest cost arrived after its prices
  were last set or kept, and no longer fits them (`priceReviewReasons` in `@pms/shared`; threshold
  `pricing.review_cost_change_percent`), until a price is set or the prices are kept (`price_review`, append-only).
  Pricing depends on inventory; inventory never on pricing.
- Stock transfers (#63, `modules/inventory`, `TRF`): between two active locations of the signed-in branch. A draft
  is checked when saved and again when posted (`transfer.policy.ts`): the lot at the branch with enough at the source,
  a unit of its product, nothing expired, blocked or recalled to a sellable location. Posting writes a `transfer_out`
  and a `transfer_in` movement per line at the lot's own cost; a posted transfer never changes (trigger). Read with
  `inventory.adjust` or `reports.stock`, made with `inventory.adjust`; out of quarantine also needs `batches.block`.
  The web's stock locations (`useLocations`) live in the inventory feature; `ProductPicker` in catalogue.
- Batch status and recalls (#64, `modules/inventory`, `RCL`): `batch.status` (`ok`, `blocked`, `recalled`) says
  whether a batch may be sold; `batch_block` keeps every change (append-only), and a recalled batch stays recalled
  (trigger). Block and unblock with `batches.block`; a block holds the batch where it is. A recall names a product's
  batch numbers, recalls every batch with them (any expiry) and moves the branch's stock of them to the default
  Quarantine with `RCL` movements, in one transaction. One exit rule for every document that takes stock out
  (`stock.policy.ts`: `stockRestriction`, `mayLeave`, `mayMoveTo`): expired, recalled, blocked or quarantined stock
  leaves only by a supplier return or a disposal, and moves only into Quarantine. The batch page is the recall
  trace (`GET /batches/:id`); documents of modules that depend on inventory are named through a
  `DocumentRefLookup` plugged in by `app.ts` (purchasing's `goodsReceiptRefs` for `GRN`).
- Expiry (#67, `modules/inventory`, `EXQ`): expired stock is unsellable by rule (`stock.policy.ts`), whatever any
  job did. The daily expiry run (`quarantineExpiredStock`, started by `server.ts` through `lib/dailyJobs.ts`: at
  start-up, then every 15 minutes) works branch by branch, once per business date (`expiry_quarantine`, a
  per-branch advisory lock): expired stock outside Quarantine moves to the default Quarantine with `EXQ` movements
  (numbered only when something moved), with an `expired_quarantined` alert; lots that came within the shortest
  `expiry.near_expiry_days` threshold since the last run raise a `near_expiry` alert. Background work uses the
  system actor (`userId` null). `GET /expiry` (near-expiry list by threshold with suggested actions from
  `expiry.policy.ts`, expired stock still held, or one month) and `GET /expiry/calendar`; worth at cost only with
  `costs.view`. Alerts (`modules/alerts`, `raiseAlert` inside the caller's transaction; one per kind, branch and
  business date) are never removed, only acknowledged once (trigger); the home page lists the open ones.
- Disposals and supplier returns (#68): held-back stock leaves only from Quarantine (`quarantine.policy.ts`), by a
  disposal (`modules/inventory`, `DSP`, `inventory.dispose`: method, 2–6 witnesses, authority reference) or a return
  to the supplier (`modules/purchasing`, `SUR`, `purchasing.manage`), both at lot cost, numbered, never changed
  (triggers). A lot goes back only to the supplier of the receipt that brought it in. The return raises its credit
  note through payables' `creditSupplierReturn` in the same transaction (cost plus the invoice's share of VAT, capped
  at what is unpaid); `credit_due` keeps what was owed, so the rest shows as still owed. `GET /quarantine-stock`
  lists what can leave; purchasing plugs `supplierReturnRefs` (`SUR`) into the document lookup.
- Stock valuation (#69, `modules/inventory`, `costs.view`): `GET /stock-valuation` values stock at lot cost now
  (balances) or at the close of a past business date (sum of movements), grouped by lot, location, product or
  category in a pure policy (`valuation.policy.ts`, `Money`, 4 decimals). Nothing is stored. The web page exports
  to Excel with number columns (`writeXlsx` `numberColumns`).
- One source of truth (#83, ADR-0016): quantities only from the ledger, read through `findStockPositions`
  (`positions.repository.ts`); what counts only from `stock.policy.ts` (`isSellable`, `isUsable`, `mayLeave`),
  never re-stated in SQL; value = quantity × lot cost; financial figures on stock (COGS, write-offs) are sums of
  movements, and any document copy is checked against them. Low stock: `findLowStock` feeds the reorder suggestions
  and the daily `low_stock` alert (`checkLowStock`, `low_stock_check` keeps each day's low products so only newly
  low ones alert).
- FEFO allocation (#70, `modules/inventory`): `allocateStock(tx, actor, request)` is called by other modules inside
  their transaction (POS in M4) and returns which lots each line comes from; the caller posts the movements. The
  pure `fefo.policy.ts` sells only sellable stock, nearest expiry first. Locking is a transaction-scoped advisory lock
  per branch and product (pms_app cannot `SELECT … FOR UPDATE` ledger tables). A chosen other lot needs
  `inventory.fefo_override` and a reason and is audited (`stock.fefo_override`); a held-back lot is never chosen
  (`LOT_NOT_SELLABLE`). `stockOut.test.ts` is the matrix of held-back stock against every exit document.
- Payment methods and credit customers (#85, `modules/finance`, `modules/customers`): payment methods are data
  (`payment_method`, seeded CASH, TELEBIRR, CBE-BIRR, BANK, CREDIT); code and kind never change (trigger), one cash
  method (always active) and at most one credit method; cash and credit take no reference. Customers (`C00001`
  series) carry a `credit_limit`; what they owe is never stored (ADR-0016), it will be summed from credit sales and
  payments (#93). Read with `pos.sell`, `finance.manage` or `reports.all`; changed with `finance.manage`. Supplier
  payments keep their own fixed method list (`SUPPLIER_PAYMENT_METHODS`) for now.
- Cash drawers and shifts (#86, `modules/shifts`, `SHF`): a shift is one user on one drawer of the branch, opened
  with a float; partial unique indexes allow one open shift per drawer and per user, so two openings at once cannot
  both win. Pay-ins and pay-outs (`cash_movement`, append-only, only into an open shift) have a reason; a pay-out
  cannot exceed the cash the drawer should hold. The close is a blind count by denomination (`DENOMINATIONS`,
  `countedCash` in shared): the expected cash is derived under the shift's lock from its documents
  (`expectedCash`: float + cash sales − cash refunds + pay-ins − pay-outs, ADR-0016) and recorded with the count and
  the variance; beyond `shift.variance_note_threshold` it needs a note. A closed shift never changes (trigger).
  The cashier sees no expected cash while the shift is open; `day.close` and `reports.all` do. `shift.own` works
  one's own shift; `day.close` closes anyone's and keeps the drawers. Sales and refunds post the cash they take or
  pay into the shift's own ledger (`recordShiftCash`: `cash_movement` kinds `sale` and `refund`, referring to the
  document), so the shifts module never reads the sales tables.
- Counter sales (#87, `modules/sales`, `SAL`): `POST /sales` completes a sale in one transaction, in the seller's
  open shift (`requireOpenShift`). Lines are in any sellable unit (base quantity = quantity × factor) at the price
  in force; shelf prices include tax, and each line keeps its tax category, rate and the tax it includes
  (`saleTaxRate`, `saleTotals` in shared: VAT at the rate in force on the business date, `salesTaxOn` in the tax
  module, on goods standard-rated that day, under the `vat` regime; none otherwise). Stock comes from `allocateStockLines` (FEFO, never from lots expiring within
  `expiry.sale_block_days`; a chosen lot other than FEFO's needs `inventory.fefo_override` and a reason, kept on the
  line). `sale_line_lot` and the `sale` movements are written from the same allocations (a test checks them).
  Payments add up exactly to the total (`PAYMENT_MISMATCH`); cash keeps tendered and change, and with cash among
  them the total is rounded to `pos.cash_rounding` as a separate rounding amount. Customer credit is refused until
  #93; Rx and controlled lines (`PRESCRIPTION_REQUIRED`) until M5. A deferred trigger checks at commit that lines,
  lots and payments add up; nothing is ever changed. The `idempotencyKey` is locked for the transaction: the same
  request again returns the sale (200), another request with that key is `IDEMPOTENCY_KEY_REUSED`.
- Discounts (#89, FR-POS-4): a line's own (`discount`) and the sale's, each a percent or an amount; the sale discount
  is spread over the lines in proportion to what is left of them (`Money.allocate`), so each line keeps its tax on
  what it sells for (`saleTotals`). Stored per line (`discount`, `sale_discount`; line total = quantity × price less
  both) and on the sale (`discount_total`, the trigger checks it). Above the seller's limit
  (`role.discount_limit_percent`, held against each line; `discountPercent`, `withinDiscountLimit`) the request
  carries an approval by someone whose own limit covers it (ADR-0010 amendment); the approval is left out of the
  request hash. A discounted line below the cost of its lots is `BELOW_COST` unless `pos.allow_below_cost`
  (`lineBelowCost`). `GET /counter/settings` also gives the seller's limit, so the counter asks before sending.
- Receipts (#90, FR-POS-7): `completeSale` issues the receipt in its transaction through a `ReceiptIssuer`
  (`receiptIssuer.ts`; V1 `internal`, labelled "not a tax receipt"; a fiscal issuer fills `fiscal_number` and
  `fiscal_qr` later, ADR-0006, ADR-0013). `GET /sales/:id/receipt` is the sale without costs plus the letterhead, the
  issuer, prints so far, `pos.receipt_width` and `ui.default_language`. `POST /sales/:id/receipt/prints` records a
  print before the browser prints (`receipt_print`, numbered under an advisory lock): print 1 is the original, later
  ones are COPY and audited (`sale.receipt_reprinted`). The page (`/sales/:id/receipt`, `?print=1` prints at once,
  F9 at the counter) draws 48 mm or 72 mm wide on CSS named pages `receipt-58`/`receipt-80`, in its own language
  (`i18n.getFixedT`), with a Code 128 barcode of the sale number for returns.
- Held sales (#91, FR-POS-5, `heldSales.service.ts`): `held_sale`/`held_sale_line` are drafts, not documents: no
  number, no stock reserved, no price fixed (ADR-0016: stock is only what the ledger says). Anyone with `pos.sell` at
  the branch holds (`POST /held-sales`, units must exist), finds (`GET /held-sales`, keyword search over the note, the
  holder and the products), recalls (`POST /held-sales/:id/recall`: deleted as it is returned, so only one counter
  gets it) and removes them (`DELETE`, `POST /held-sales/remove-stale`; audited as `sale.held_discarded`). Older than
  `pos.held_sale_days` is `stale`. The counter re-reads every recalled product, so prices and stock are today's.
- Voids and customer returns (#92, FR-POS-8, G16, ADR-0007, `returns.service.ts`): reversal documents; the sale never
  changes. `POST /sales/:id/void` (`pos.void`, `sale_void`, `VOD`) only while the sale's shift is open
  (`shiftStaysOpen` locks it), never after a return (`SALE_NOT_VOIDABLE`); above `pos.void_approval_above` it carries
  an approval. It posts `void` movements putting every `sale_line_lot` back at its location and cost, and the sale's
  cash out of that shift (`refund` cash movement). `POST /sale-returns` (`pos.return`, idempotent, `SRT`) takes back
  lines in the returner's open shift, at most sold less returned (the deferred trigger checks each lot); each line
  refunds its share (`returnShare`, cumulative so returns add up to the line), rounding only when the return completes
  the sale (`returnRounding`). Stock goes to the branch's Quarantine at the original lots' cost (`sale_return`
  movements, so COGS and returns net out); `restock` needs `rx.dispense` (a pharmacist) and a lot with no
  `lotRestriction`, and goes back where it was sold from. A credit refund needs the sale's customer and is at most what
  is still owed on it (`giveCreditBack`). Both lock the sale
  (`lockSaleReversals`). `GET /sales/by-number/:number` finds a sale as typed or scanned; `/sale-returns` is the page.
- Credit sales (#93, FR-POS-9, ADR-0007 §3, `credit.service.ts`): a sale paid partly or wholly with the `credit` method
  names an active customer (`sale.customer_id`; a deferred trigger refuses credit without one). What a customer owes is
  never stored (ADR-0016): the `customer_credit_entry` view derives it from credit sales, their voids and credit-refunded
  returns. `takeCredit` locks the customer (`pms.customer_credit`) and checks the limit inside the sale's transaction,
  so two counters cannot together pass it (`CREDIT_LIMIT_EXCEEDED`, 409). `GET /customers/:id/credit` (counter,
  finance, reports) gives limit, balance and what is left; `GET /customers/:id/statement?from&to` (finance, reports;
  last 30 days by default) gives opening, entries with the running balance and closing. The counter finds the customer
  with `CustomerPicker` (keyword search); `/customers/:id/statement` is the page. Payments received come with
  receivables (M6, FR-FIN-4).
- Business day close (#94, FR-FIN-2, `dayClose.service.ts`): `POST /day-close` (`day.close`) closes a branch's day once
  every shift of it and the days before is closed (`DAY_NOT_CLOSABLE`: `open_shifts`, `closed`, `future`); `day_close`
  keeps who and when, and every date up to the latest close is locked. Documents are dated with `postingDate`
  (organization module): today, or the day after the last close, under a shared `pms.business_day` lock that a close
  takes alone. **New posting code must date documents with `postingDate`, never `businessDate(now)`** (reads and
  expiry checks keep the calendar date). The `refuse_closed_day` triggers (migration 0032) refuse any posting table row
  dated into a closed day (`DAY_CLOSED`, mapped in `errorHandler`); add a new dated posting table to them. Typed dates
  (supplier payments, credit notes) are refused with a field error. `GET /day-close?date` (managers, finance, reports)
  is the day report, read from the documents (ADR-0016): counts, takings by method, references, shift cash;
  `/day-close` is the page and prints on A4.
- Users (#100, `features/admin`): `/users` finds users by every word typed (`GET /users?search=`, username and full
  name through `pms_search_key`, computed per row: tens of users); `/users/new` and `/users/:id` add and change them
  and reset passwords (one-time password shown once). A new user works at the signed-in branch; there is no branch
  list until branch management. The E2E journeys add their users through these screens (`addUser` in
  `e2e/support/ui.ts`).
- The counter (#88, `features/sales`, `/counter`, `pos.sell`): `GET /counter/products/:id` gives a product's
  priced sellable units and what may be sold now (`saleAvailability`: the same `sellableLots` rule FEFO allocates
  from, so the screen never promises stock a sale would refuse); `GET /counter/settings` the cash rounding. The cart
  and payment arithmetic are pure (`cart.ts`, on `saleTotals` and `changeDue` from shared). Each sale has one
  `crypto.randomUUID()` idempotency key, kept on a retry and renewed only after success.
- Stock adjustments (#65, `modules/inventory`, `ADJ`): posted when sent, never changed (triggers); a reason code
  (`damage`, `breakage`, `loss` take out, `found` adds, `correction` either way) and a note. Lines name a lot at a
  location, or for found stock a batch the branch has no lot of, which becomes a new lot (source `found`) at the
  product's last bought cost at the branch, 0 if never bought. The exit rule holds (`adjustment.policy.ts`). Value =
  every line at lot cost, in and out alike; above the user's limit (`role.adjustment_limit`, the highest of their
  active roles that grant `inventory.adjust`; null is no limit, new roles start at 0) the request carries a second
  user's approval (`inventory.adjust_approve`, verified with the approvals module and stored with the adjustment),
  or answers `APPROVAL_REQUIRED`. Approvals and sign-ins share one per-computer `AttemptLimiter` (`app.ts`).
- Stock counts (#66, `modules/inventory`, `CNT`): `open` → `submitted` → `posted`, or `cancelled`; `reopen` sends a
  submitted count back with a reason (`count.policy.ts`). Starting one lists the lots the branch holds in its scope
  (location or all; every product, a category, or chosen products) as lines; lots found in scope are added as they
  are counted. A per-branch advisory lock and `STOCK_COUNT_OVERLAP` keep two unfinished counts off the same lot and
  location. Counting is blind: expected quantities only once submitted, to `inventory.adjust_approve` or
  `reports.stock`. Posting (`inventory.adjust_approve`, never by whoever started or counted it) reconciles with what
  moved since each line was counted (expected = balance now − movements after `counted_at`), writes a `count`
  movement per line that differs at lot cost, and keeps expected quantity and cost on the lines (triggers then freeze
  the count).
- ESLint refuses runtime imports of `kysely`/`pg` outside repositories and `src/db` (type imports are fine).
- Request and response schemas are zod contracts in `packages/shared/src/contracts`. Every endpoint is listed in
  `apps/api/src/openapi/operations.ts`; `npm run openapi` rewrites `docs/api/openapi.json` (served at `/api/v1/openapi.json`).
- Errors: throw `AppError` (or `ValidationError`, `NotFoundError`) with a code from `ERROR_CODES` in `packages/shared`;
  the status comes from the registry. A new code goes into `ERROR_CODES` and `docs/api-errors.md` in the same PR
  (a test compares them). Never `res.status(...).json(...)` for an error.
- Settings are read once by `loadConfig()` (`apps/api/src/config.ts`); add new ones to its schema and `.env.example`.
- Log through the injected pino logger; never `console.log` in the API. Secrets and patient contacts are redacted.

## Authentication (#18, ADR-0009)

- Every endpoint needs a session unless its `operations.ts` entry says `auth: false`. Mount new routes behind
  `sessionGuard(db, limits)()` (see `modules/auth/auth.routes.ts`); read the session with `signedIn(req)`, never
  from the request body. The guard also enforces CSRF (`X-CSRF-Token` on unsafe methods), the idle lock and the
  forced password change.
- Passwords and PINs: only `hashSecret`/`verifySecret` (`lib/password.ts`, Argon2id). Never log or return them;
  the logger blanks password, PIN, token and cookie fields.
- Sign-in failures always answer `INVALID_CREDENTIALS`, never which part was wrong.
- Tests sign in through the API: `addStaff` and `signIn` in `apps/api/src/tests/staff.ts`. `resetBusinessData`
  empties users and sessions and puts the seeded roles back as migration 0004 made them.

## Authorization (#19, ADR-0010)

- Check permission codes, never role names: `authorize('code')` after the guard, e.g.
  `.get('/users', guard(), authorize('users.manage'), …)`; `authorize('a', 'b')` lets through either (list the
  others as `alsoPermitted` in `operations.ts`; a page's `permission` in `PAGES` takes the same list). Codes live in `PERMISSIONS`
  (`packages/shared/src/permissions.ts`); a new code needs a migration that inserts it into `permission`.
- Give every signed-in endpoint outside `/auth` a `permission` in `operations.ts`. The authorization matrix
  (`apps/api/src/tests/authorization.test.ts`) tests each one against a user lacking it and a user holding it alone.
- Clinical permissions also need a qualification (`QUALIFICATION_REQUIRED`); the session's `permissions` already
  leave out what the qualification does not allow.
- Actions that need a second person use `verifyApproval` (outside the transaction, so failures are counted),
  then `recordApproval(tx, …)` inside the transaction of the action.
- Changes to roles, a user's roles or activation take `lockAccessChanges(tx)` first and end with
  `assertAdministratorRemains(tx)`.

## Audit trail (#20, ADR-0011)

- Every security event and business change writes an audit event with `recordAuditEvent(tx, …)`
  (`modules/audit`), inside the transaction of the change, last (it locks the chain until commit).
- Actions come from `AUDIT_ACTIONS` (`packages/shared/src/audit.ts`); add new ones there, never rename one.
- The actor comes from the session: `auditActor(req)` in controllers; `SYSTEM_ACTOR` for setup and CLI work.
- Put what changed in `data` (before and after), never passwords, PINs or tokens.
- `audit_event` is append-only for everyone; `resetBusinessData` leaves it alone. Tests compare events written
  after the head's `seq` at the start of the test.

## Web app (#21, ADR-0012)

- `apps/web/src`: `app/` is the shell (providers, routes, session gate, layout, navigation rule), `features/<domain>/`
  holds `api.ts` (typed endpoint functions), `queries.ts` (TanStack Query keys and hooks) and the pages.
  `features/admin` is the reference feature.
- Pages never call `fetch`: every request goes through `lib/api.ts` (`api.get/post/…`), to `/api/v1`, with the
  session's CSRF token. Failures are `ApiError` with the registered code; show them with `errorMessage(t, error)`.
- A new page gets an entry in `PAGES` (`app/navigation.ts`) with its permission, and its route goes through
  `guarded(...)` in `app/routes.tsx`. The sidebar and the guards both read that one rule. A menu page also belongs
  to one section in `SECTIONS` (same file), which the sidebar shows as a collapsible group, and has an icon in
  `app/menuIcons.ts` (Lucide; the type system and a test check both).
- The server decides the session state (signed out, idle lock, forced password change); `SessionGate` only shows the
  matching screen. Screens behind it read the session with `useSignedIn()`, never from the query cache.
- Every text goes through i18next (`t('group.key')`): add it to both `i18n/en.ts` and `i18n/am.ts` (a test checks
  that the keys and placeholders match). Amharic is the default. Never hard-code text in a component.
- Records are picked by keyword search, never from a dropdown of a table: lists grow past one page and a dropdown
  hides the rest. A list page has a debounced search box (kept in the address as `q`) backed by the API's `search`
  parameter; a form or filter that needs a record uses a search picker (#96). `components/SearchPicker.tsx` is the
  one component: a keyboard combobox that asks the server for one page (`limit`) of what is typed and offers no
  whole list; `SupplierPicker`, `ReferencePicker` (categories and the other reference lists), `GenericPicker`,
  `PatientPicker`, `FacilityPicker`, `PrescriberPicker`, `ProductChoicePicker` (a product as a form field),
  `PrescriptionPicker` (prescriptions that may still be dispensed, for the counter), `DispensingOrderPicker` (orders
  the cash desk may take payment for) and the audit log's user filter
  are built on it
  (`ProductPicker` and `CustomerPicker` add their own keys). A list endpoint a picker uses takes `search` and a
  page size (`GET /reference/:kind` and `GET /generics` take `PickListQuery`).
  A filter kept in the address reads its record back by id (`GET /reference/:kind/:id`, `GET /suppliers/:id`).
  In tests, `pick(user, label, typed, option)` (`src/tests/pick.ts`) picks a record. A `<select>` is only for a
  short fixed set: an enum, a status, a product's units, a branch's locations.
- Dates: show them with `<DateText>`, enter them with `<DateField>` (both follow the user's calendar). The API takes
  and gives Gregorian ISO dates; never convert in a page.
- Tests: `renderApp(path)` (`src/tests/renderApp.tsx`) renders the whole app in memory; `fakeApi(on(...))` replaces
  `fetch` and records the calls. Query by role and label, as a user would.

## Production images and E2E (#22, ADR-0005)

- One image (`Dockerfile`): the API bundle serving the web build (`WEB_DIR`), the CLI tools as `api/dist/*.mjs`
  (`node api/dist/setup.mjs`, `create-admin.mjs`, `app-role.mjs`, `audit-verify.mjs`) and the migrations.
  A new command-line tool goes into `apps/api/scripts/build.mjs` too.
- `deploy/compose.yml`: PostgreSQL 18, a `migrate` step (migrations as the owner, then the API's user), the API,
  and Caddy (HTTPS with its own local CA, `TRUST_PROXY=1`). A package needed at run time (including by
  migrations) belongs in `dependencies`, or the image lacks it.
- E2E journeys (`e2e/journeys`) run against that stack through Caddy, like a counter PC. They start from a fresh
  installation, run in file order (`01-`, `02-`…; later ones reuse the administrator of the first), use the UI
  texts from `apps/web/src/i18n`, and run server commands with `runInApi` (`e2e/support/server.ts`); sign-in
  helpers are in `e2e/support/ui.ts`. Keep each journey a real user's path; edge cases belong in component or API tests.

## Database rules (ADR-0002)

- Migrations (`apps/api/src/db/migrations`, `.cjs`) are the only source of schema truth; forward-only; no DDL at runtime.
- `apps/api/src/db/types.generated.ts` is generated by `npm run db:types`; never edit it by hand.
- SQL lives only in repositories, through Kysely. Repositories take a `Queryable` as their first argument.
- Transactions are opened only with `withTransaction` (`apps/api/src/db/tx.ts`), by services.
- The API connects as `pms_api` (member of `pms_app`), never the owner; it refuses to start otherwise.
  New tables are readable and writable by `pms_app` by default; append-only tables revoke UPDATE and DELETE in their migration.
- `date` columns arrive as `'YYYY-MM-DD'` strings, `numeric` as decimal strings. Never convert them to floats.
- Keys are `uuid DEFAULT uuidv7()`; tables have `created_at`/`updated_at` (trigger `set_updated_at`). Organization,
  branches, locations and number series are deactivated, never deleted (the API's role has no DELETE on them).
- Tests that need business data reset it with `resetBusinessData` (`apps/api/src/tests/fixtures.ts`, as the owner);
  add each new business table there.

## Organization, settings and numbering (#17)

- One organization per installation; everything a branch owns carries `branch_id`. Every branch starts with one
  default location of each kind (`sellable`, `store`, `quarantine`).
- Settings are typed: each key has a zod schema, a default and whether a branch may override it, in the
  `SETTINGS` registry (`packages/shared/src/settings.ts`). Write them only through `writeSetting` (checked first);
  read with `readSettings`/`readSetting` (branch → organization → default). A key is never renamed or reused.
- Document numbers come only from `nextDocumentNumber(tx, …)` (`modules/numbering`), called inside the transaction
  that posts the document: gapless per branch, type and year (`B01-SAL-2026-000123`). Types are listed in
  `DOCUMENT_TYPES` (`packages/shared`); a code is never changed or reused.

## Shared primitives (`packages/shared`, 100% test coverage enforced)

- **`Money`**: exact ETB arithmetic on decimal strings (4 decimals inside, round to 2 for documents with `round()`).
  Never `parseFloat`, `Number()` or `Math.round` on an amount. Rounding is half away from zero; `allocate()` splits
  an amount so the parts add up exactly; `format('am' | 'en')` for display.
- **Pricing** (`pricing.ts`): markup over cost per unit (`checkMarkup`), the highest price within a cap, price per base unit.
- **CSV** (`csv.ts`): `parseCsv` reads what spreadsheets write (quotes, `;` or tab separators, a byte-order mark); `toCsv`.
- **Quantities**: whole base units only (`assertQuantity`, `toBaseUnits`, `formatQuantity` for "3 Box + 4 Strip + 2 Tablet").
- **Dates**: Gregorian `'YYYY-MM-DD'` strings (`dates.ts`), never a JS `Date` for a calendar day. `businessDate()` gives
  the day in Africa/Addis_Ababa; `expiryFromMonthYear()` for "EXP 03/2027". Ethiopian dates (`ethiopianDate.ts`) are
  for display, entry and fiscal years only; they are converted, never stored.

## Rules that must never be broken (ADR-0004)

- Stock is integer base units. Only the `inventory` module writes stock tables.
- `stock_movement` and posted documents are append-only. Corrections are reversal documents. Never delete business data.
- Sellability (not expired, not blocked/recalled, sellable location) is checked inside the transaction that issues stock.
- FEFO is the default. Overrides need a permission and a reason.
- Money is `numeric` in the database, decimal strings in the API, `Money` in code. No floating-point money.
- SQL is always parameterized. Branch scope comes from the session, never from the client.
- Every bug fix comes with a regression test that fails before the fix.
