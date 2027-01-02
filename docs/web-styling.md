# Web styling: design tokens, components and rules

How the web app is styled with Tailwind CSS ([ADR-0018](adr/0018-tailwind-css-design-system.md), #195). The hand-written stylesheet it replaced is gone (§4).
Read this before you change a screen's look or add a module.

## 1. Where styles live

| File | What it holds | Who changes it |
|---|---|---|
| `apps/web/src/styles.css` | The entry: the layer order, then the imports. Nothing else | Rarely |
| `apps/web/src/styles/theme.css` | **Every design token** (§2), under `@theme` | When the design system changes, with the owner's approval |
| `apps/web/src/styles/base.css` | The short base, in the `base` layer: the page's font and colours, the focus ring, the print pages, the recovery codes' print view | Rarely: elements and the page only, never a class (§4) |
| `apps/web/src/components/ui/` | The design-system components (§3), one concern per file, with tests | When a component is added or changed |

The layers are fixed in this order: `theme, base, components, utilities`.
- A later layer always wins, whatever the specificity, so a utility always wins over the base.
- Tailwind's reset (Preflight) is left out: `base.css` is our own short base. It resets nothing else, so headings,
  lists and margins keep the browser's defaults, and native `button`, `input`, `select`, `th` and `td` elements look
  as the browser draws them. Each component and element therefore sets every property it relies on (border,
  padding, radius, background, colour, minimum height); see `components/ui/styles.ts`.

## 2. Design tokens

`theme.css` defines each token once. It becomes a CSS variable (`--color-primary`) and the utilities that use it
(`bg-primary`, `text-primary`, `border-primary`). Tailwind's own palette, radii, shadows, text sizes and breakpoints
are removed, so `bg-red-500` or `text-xs` generate nothing, and the style test fails on them.

**Colours.** Contrast is measured to WCAG 2.2: each text colour on white, and on the subtle surface where it is used.

| Token | Value | For | Contrast |
|---|---|---|---|
| `text` | #1c2430 | body text | 15.6:1 |
| `text-muted` | #556070 | help text, secondary values | 6.4:1 (5.6:1 on `surface-subtle`) |
| `page` / `surface` / `surface-subtle` | #f4f6f8 / #ffffff / #eef1f4 | page background, cards, table headers | |
| `border` | #d5dae1 | dividers and card edges (decorative) | |
| `border-strong` | #8a94a3 | the edges of inputs and checkboxes | 3.07:1 (WCAG 1.4.11) |
| `primary` / `primary-hover` / `primary-subtle` | #0b6e4f / #095a41 / #e8f3ee | main actions, the current menu item | white on primary 6.3:1 |
| `link`, `focus` | #1a5fb4 | links, the focus ring | 6.3:1 |
| `info`, `success`, `warning`, `danger` | #174f94, #0a5c42, #7a4d00, #b3261e | notices and badges, each with a `-subtle` background | 7.1, 7.1, 6.7, 6.5:1 |
| `danger-strong` | #8c1d18 | text of critical notices, hover of danger buttons | 8.0:1 |

**Type.** `font-sans` is Noto Sans Ethiopic, then the system font.
- Sizes: `text-title` 24 px, `text-section` 18 px, `text-body` 16 px, `text-data` 15 px for tables, `text-small` 14 px.
- **Nothing is smaller than 14 px:** Ethiopic script reads small.
- Weights: 400, 500 and 600 only. Numbers in tables and totals use `tabular-nums`.

**Size and shape.**
- Spacing: Tailwind's 4 px steps (`p-4` is 16 px).
- `min-h-control`: 40 px, the minimum for anything a user clicks or taps.
- Radii: `rounded-sm` 4 px (badges), `rounded` 6 px (controls), `rounded-lg` 8 px (cards, notices, the dialog).
- Shadows: `shadow-card` and `shadow-dialog` only.
- Content is at most `max-w-content` wide (1440 px).

**Breakpoints.**

| Prefix | From | Meaning |
|---|---|---|
| (none) | 0 | one column: phones, and 200% zoom on a 1366 px counter screen (683 px) |
| `sm:` | 640 px | two columns of filters |
| `md:` | 1024 px | tablets and small laptops |
| `lg:` | 1100 px | the full sidebar instead of the icon rail |
| `xl:` | 1366 px | the counter PC |

**States.**
- Hover changes a colour only; nothing appears only on hover.
- Every control has the 3 px focus ring when reached by keyboard (`focusRing` in `components/ui/styles.ts`).
- Disabled controls are faded (`opacity-55`). Invalid inputs get a red edge (`aria-invalid`), with the message
  linked by `aria-describedby`.
- No animation and no gradients. Transitions stop under `prefers-reduced-motion`.

## 3. Components

Import from `components/ui/index.js`. Each has a test beside it.

| Component | Use |
|---|---|
| `PageContainer` | the content area of a page, up to 1440 px wide. The padding around it is the shell's (see §4) |
| `PageHeader` | the page's only `h1`, its description, a back link and actions |
| `Card` | a section with a heading (`<section>` named by it); the only card |
| `FilterBar` | a page's filters in a grid, with a line on what is shown. `role="search"` for a report's filters. Never printed |
| `Field` | a control with its label above, for filters; `FormField` adds the hint and error |
| `SummaryStrip` | a page's key figures in a row (a `<dl>`), such as a report's totals |
| `Button`, `ButtonLink` | variants `primary`, `secondary`, `quiet`, `danger`; an optional Lucide icon beside the text, never instead of it. `type` defaults to `button` |
| `Input`, `Select`, `Textarea`, `Checkbox` | native controls, styled. `Input type="file"` gets the file style. `FormField` and `SelectField` (in `components/`) add the label, hint and error |
| `Table`, `Th`, `Td`, `TotalRow` | a semantic table in a card, named by its visible heading. It scrolls sideways inside the card, by keyboard too. `numeric` right-aligns with tabular figures; `Th scope="row"` reads as the row's name |
| `Badge` | a short status; the colour only repeats the words |
| `Notice` | `info`, `success`, `warning`, `critical`. Critical is an alert (read out at once); the others are status messages. `standing` makes it a note that is part of the page and is not read out ("not a statutory statement") |
| `EmptyState`, `Loading` | nothing to show, and what to try; the waiting text |
| `Dialog` | a modal on the native `<dialog>`. No Radix: its scroll lock injects a `<style>` element, which the CSP blocks |
| `Pager` | which records of a list are shown (printed), with previous, next and rows per page: 10, 20, 50 or 100 (#222), never printed. A list with a fixed size leaves out `onPageSize`. Lists that keep their filters in the address keep the page and its size there too (`page`, `size`) |

**Rules for components:**
- **One of each.** Restyle an existing component in place (`FormField`, `SearchPicker`, `ReportPeriod`, …) and
  keep its API; never make a second version.
- **Variants are typed props** mapped to fixed class lists (`tone="warning"`). Components take no `className` that
  could change their look. Layout components accept one for outer spacing only (`mt-6`), and the type allows nothing else.
- **Class names are written in full:** `'bg-danger-subtle'`, never `'bg-' + tone` or `` `bg-${tone}` ``.
  Tailwind finds the classes it generates by reading the source, so a class built from pieces is never generated.
- **No new hand-written CSS** for components. CSS goes in `styles/` only for what utilities can't say (`@page` sizes).
- **No runtime styling helpers** (`clsx`, `tailwind-merge`, `cva`) and no component library.

## 4. The move from the legacy stylesheet (done)

The old stylesheet (`styles/legacy.css`, 1,393 lines at T1) sat in a `legacy` layer under the utilities while each
screen moved, under these rules:
1. **One owner per element.** An element was styled by legacy classes or by utilities, never both.
2. **The legacy stylesheet only shrank.** New screens used only `components/ui` and utilities.
3. **Delete as you migrate.** A legacy rule was deleted in the PR that removed its last use.
4. Class names built from pieces were listed until their pages moved; there are none now.
5. When the legacy layer was empty, it was removed, and our own short base took the place of Preflight (T5.5).

What each step changed is kept below, as a record.

**Since the pilot (T3):**
- The legacy colour variables (`--bg`, `--muted`, `--border`, `--primary`, …) point at the theme's tokens, so
  unmigrated pages take the new colours. Legacy controls (`button`, `input`, `select`) have the strong border
  (`border-strong`, 3:1 against the page).
- The shell (top bar, menu, status banner, switch-user dialog) is built from utilities and `components/ui`.
- The page area, `<main class="content">`, stays legacy until T5: the legacy rule `.content h1` sizes the title of
  every unmigrated page, and its padding is the padding of every page. `PageContainer` therefore adds none.
- `QueryState`, `ReportActions` and `ReportPeriodFields` are restyled in place. A page that passes its own fields to
  `ReportPeriodFields` shows them in its old style until that page migrates: wrap each in `Field`.

**Since the shared form pieces (T4.0):**
- `FormField`, `SelectField`, `AttachmentList` and the import wizard are built from utilities, and every form
  that uses them takes the new look. Their parts (`fieldStack`, `fieldLabel`, `fieldHint`, `fieldError`,
  `fileControl`) are in `components/ui/styles.ts`, for the few fields a page writes by hand.
- A page's own `.field`, `.field-hint`, `.field-error` and `.form-error` elements keep the legacy style until the
  page migrates.
- The pieces the counter shows (`SearchPicker` and its pickers, `DateField`, `ApprovalFields`, `ReferenceReuse`,
  `AllergyCheckFields`) stay as they are until the counter migrates (T4.12), so the counter changes once.

**Since the sales and finance reports (T4.1):** the sales report, exceptions, profit and loss and tax summary follow
the Profitability pilot: export and print in the page header, tables in cards, a row's documents in a card with its
Close button. Shared by every report:
- `ReportNote` (`components/ReportNote.tsx`): the line under a table on what its figures leave out;
- the pages of a row's documents: `ReportPager` then, now the shared `Pager` (`components/ui/Pager.tsx`, #222);
- `textLink`, `linkButton` and `innerTable` in `components/ui/styles.ts`: a link in a cell, a row name or figure that
  opens its documents, and a table inside a card that already has its heading.

**Since the stock reports (T4.2):** stock valuation, movement history, slow stock, near expiry, disposals, a batch's
sales and a sale's trace use the same pieces. Four additions:
- `ReportButtons` (`components/ReportButtons.tsx`): export and print in a report's page header. Every report that
  has them there uses it;
- `Table` takes a `label` instead of a `caption` when the page heading already names it, and takes neither when the
  table holds its own hidden `<caption>`. It then adds no scrolling region, since an unnamed region tells a screen
  reader nothing;
- `FilterBar` may leave out `label`. It is then no named group: use this when the page's filters had no name before,
  so the move adds no text to translate;
- `PageHeader` keeps its actions beside the title when the description is long; they used to wrap under it.

**Since the purchasing reports, money owed and the registers (T4.3):** purchase history, purchase summary, payables,
receivables and the three registers use the same pieces. Two additions:
- `Table` takes `describedBy`, the id of a note that explains its figures, and `ReportNote` takes that `id`. A screen
  reader then reads the note with the table, as payables and receivables did before;
- the registers are printed documents: only what never prints changed (the page width, the back link and the pager).
  Their headings, tables and print rules stay as they were, so their print matches `main`.

**Since the finance documents (T4.4):** supplier invoices and payments, expenses and their categories, customer
payments, customers and their statement, payment methods and tax settings use the same pieces. Additions:
- `DetailList` shows a document's facts (supplier, dates, amounts) as terms and values, one row each, in place of
  the legacy `details` list. Rows given as `null` or `false` are left out;
- `Radio` is the `Checkbox` twin for a choice of a few, inside a fieldset with its legend;
- `styles.ts` names what forms repeat: `formPanel`, `formGrid`, `formActions`, `formAlert` (a refusal from the
  server, still `role="alert"`), `fieldset` and `legend`, and `sectionHeading` for a heading with no table under it.

The customer payment receipt keeps the receipt layout it shares with the sales receipt; it moves with that receipt
in T4.11.

**Since the stock documents (T4.5):** opening stock, transfers, adjustments and counts use the same pieces, with no
additions. Their line tables hold inputs in cells (lot, unit, quantity); a cell's input sits in a box of fixed or
minimum width, so the table scrolls sideways on a narrow screen rather than squeezing it. Loading opening stock is
the shared import wizard, which moves with the catalogue import in T4.8.

**Since the batch pages (T4.6):** batches, the batch page and its correction, recalls and the expiry calendar use
the same pieces, with no additions. A batch page's sections with nothing to show keep their heading, as a
`sectionHeading` over the `EmptyState`. The calendar's bars are utilities in the table cell, drawn to a fixed width
so a month reads against the busiest one. The disposal form, the printed disposal record and the quarantine picker
they share with supplier returns are not in T4.6.

**Since purchasing (T4.7):** suppliers, purchase orders, goods receipts and supplier returns use the same pieces,
with no additions. The printed purchase order keeps its own lines table (`OrderLines`); the order's screen page shows
the same lines in a `Table`, so the print is unchanged. The printed supplier return is left as it is: wrapping it in
`PageContainer` moved its text by a fraction of a pixel on paper. Supplier import is the shared import wizard (T4.8); the supplier and quarantine pickers wait for the
counter.

**Since the catalogue (T4.8):** the product list, product page and form, generics, reference data, markup caps, price
review and the product import use the same pieces, as do the sections other modules add to the product page (prices,
purchases, stock, stock level). The reference lists' tabs are `NavLink`s styled in place. On the product list the
↑/↓ handler sits on a wrapper round the `Table`, which is left unnamed so it adds no Tab stop. A table inside a section
already named by its heading takes no label of its own. The printed labels keep their layout: only the controls above
them, inside the existing `no-print` wrappers, changed.

**Since patients and prescriptions (T4.9):** the patient, prescriber, facility and prescription lists and forms, the
allergy section and the prescription page use the same pieces. Radio groups are a borderless `fieldset` with the
field-label `legend` and `Radio`s. A prescription's states use `Badge` with the tones the expiry page uses. The
allergy summary and the patient, prescriber, facility and prescription pickers wait for the counter (T4.12), where
they are shown too.

**Since administration and account (T4.10):** users, roles, settings, the audit log, system status, the home page
with its tiles and stock alerts, the account page and the signed-out screens (sign-in, two-step, password, lock) use the
same pieces. The signed-out screens share `authScreen`, `authCard` and `authTitle`; a one-time password or key uses
`secretCode`; a stock alert or a system problem is an `alertItem` with the `alertEdge` of its level (all in
`components/ui/styles.ts`). The printed recovery-code sheet (`RecoveryCodesList`) keeps its layout.

**Since shifts and sales documents (T4.11):** shifts, my shift, cash drawers, returns and voids, dispensing orders and
preparing an order use the same pieces. The day close report, the receipts, the dispensing labels and the paper slips
are printed documents: only what does not print changed (the controls above them, now hidden with `print:hidden`), and
their print screenshots match main. The counter's own pieces (`DispensingPanel`, `HeldSales`, the pickers) wait for
T4.12.

**Since disposals (T4.7b):** the disposal form and the Quarantine picker it shares with returns to the supplier use
the same pieces; a table named by a heading already on the page takes `labelledBy`. The printed disposal record keeps
its layout: only its back link and print button changed.

**Since the counter's shared pieces (T4.12a):** the search box that picks a record (`SearchPicker`, and every picker
built on it), the product and customer pickers (`pickList` and `pickOption`), the date field, the approval fields and
the allergy check use the same pieces. Their keyboard steps, roles and names are unchanged. `AllergySummary` is printed
in the patient's dispensing history, so it keeps its layout for now.

**Since the counter (T4.12b):** the counter, its held sales and the prescription panel use the same pieces. The sale's
lines, the held sales and the prescription items keep a plain table that scrolls in its own box, not `Table`: a named
`Table` is a focusable region, which would add a Tab stop at the till. The keys, the order of the fields and every
name are unchanged.

**Since the shell (T5.1):** the frame, the sign-in splash, the "not allowed" line and the QR code no longer use the
legacy stylesheet. Text kept for screen readers uses Tailwind's `sr-only` (the legacy `visually-hidden` is gone); the
skip link is `sr-only` until it has focus. From tablet width the top bar stays on one line: the branch and user text
wraps in its own space. `FilterBar` takes `align`: `"controls"` (the default) lines the fields up by the bottom of
their boxes, which suits date fields; `"labels"` lines them up by their labels, so a hint below one field no longer
lifts it above the others. A button or checkbox in a `"labels"` bar sits in `besideFields`, which drops it by a
label's height. The product search's button now sits beside the search box, with the other filters below.

**Since the registers (T5.2):** day close, the controlled drug register, the prescription register and a patient's
dispensing history are built from `components/PrintedDocument.tsx`: `DocumentHeader`, `DocumentDetails`,
`DocumentTable` with `DocumentTh` and `DocumentTd`, and the `documentHeading`, `documentText` and `documentQuiet`
classes. On screen they have the page title, cards and table look of the other pages. Each also carries `print:`
classes that restore what it printed with before (the browser's heading sizes and bold, a 1.4rem title, thin grey cell
rules, the quiet text's colour), so the print screenshots of these four pages match the previous ones pixel for pixel.
A table whose section is already a region of the same name takes `inRegion`, so it is not named twice.
`AllergySummary` draws its coloured edge with utilities and looks as before, on screen and on paper. The legacy
`page-head`, `badge`, `ul.plain`, `allergy-record` and `register-page` rules are gone; `details`, `number`, `muted`
and the `printed-document` print rules stay until the disposal, supplier return and purchase-order prints move (T5.3).

**Since the other prints (T5.3):** the disposal record, the supplier return note and the printed purchase order (with
its `OrderLines`) use the same pieces, plus `documentTitle` for a title that stands alone, `DocumentTd signature` for
a row left for a handwritten signature, and `documentSignatures` for the signing lines at the foot. The supplier return
and purchase order's back link and print button are the app's `textLink` and `Button`, hidden with `print:hidden`. The
legacy `details`, `number`, `muted`, `notice`, `document-*` and `table.signatures` rules and the page-title rule
(`.content h1`) are gone. The `printed-document` print rules stay only for the allergy summary's table in a patient's
dispensing history; they go with the element rules (T5.5).

**Since the receipts and labels (T5.4):** the sale and customer-payment receipts share `components/receiptStyles.ts`
(the roll width, its named print page and the receipt's parts). The shelf labels, dispensing labels, paper slips and
recovery codes are styled with utilities in their own files, and `print:hidden` replaces the legacy `no-print`. On
screen and on paper they look as before; only the recovery codes' print button is now the app's `Button`. What is
left in the legacy layer are the element rules (with `button.primary` and `a.button`), `.content`, `.filters`,
`.actions`, `tr.warning`, the `printed-document` table rules and the print page rules: `@page` for A4 and for the two
receipt rolls, and the rule that prints recovery codes alone (keyed to the `recovery-codes` class). T5.5 moves the page
rules into the base layer and removes the rest.

**Since the base (T5.5):** `legacy.css`, the `legacy` layer and `npm run styles:unused` are gone. `styles/base.css`
holds what every page shares and no utility can say: the page's font, size, line height and colours, `box-sizing`,
no body margin, form controls taking the page's font, the focus ring, and the print pages (`@page` for A4 and the two
receipt rolls). While recovery codes are shown, `RecoveryCodesList` marks the body with `data-print-alone` and
itself with `data-print-alone-target`, and the page prints only them; this replaces the `body:has(.recovery-codes)`
rule, so it now works in Firefox 115 too. The page frame (`<main>`) has its padding as utilities; the allergy
summary, the paper slips and the receipts give their table cells the padding and rule the legacy `th`/`td` rule gave
them, and the allergy table takes `printed` where it is printed ruled all round (a patient's dispensing history). The
headings the product page links to keep their 1rem scroll margin (`scroll-mt-4`, in `sectionHeading`).

`apps/web/src/styles/styles.test.ts` checks that no class name is built from pieces, that every class in
`components/ui` exists in the theme, and that `base.css` styles no class, so no stylesheet of classes grows back. It
runs with `npm run test:web`.

## 5. Supported browsers: cross-platform

A counter PC may run any operating system. The oldest browsers supported are:
- **Chrome and Edge 109:** the last versions on Windows 7 and 8.1;
- **Firefox 115 ESR:** the last version there and on older macOS;
- **Safari 16.4.**

Any current browser on Windows, Linux or macOS is newer.

| Guard | What it does |
|---|---|
| `build.target` in `apps/web/vite.config.ts` | Vite lowers newer JavaScript and CSS syntax to fit those browsers |
| `npm run check:css` (after `npm run build`; CI runs it) | fails if the built stylesheet uses CSS they can't apply: `:has()`, native nesting, `@starting-style`, `@scope`, popovers, anchor positioning, new colour functions without a fallback |
| E2E in Chromium 109 (CI) | the journeys run in Chromium 109 as well as in current Chromium |

**What this means when you write code:**
- Don't use `:has()`. Firefox 121 was the first to support it, so Firefox 115 ignores the whole rule.
- Don't use the `popover` attribute, container style queries or `@starting-style`.
- Don't call JavaScript functions newer than Chrome 109, such as `Object.groupBy`, `Array.prototype.toSorted`,
  `Promise.withResolvers` or the new `Set` methods. Vite lowers syntax but adds no polyfills.
- The colour opacity modifier (`bg-black/40`) is fine: Tailwind writes a plain colour first.

**Firefox** is not run in CI yet: Playwright's Firefox build is a separate download. Check a release in Firefox by
hand, on the pharmacy's PC.

## 6. The screenshot comparison

Every PR that touches styles is compared with `main`.
- **What:** every page, in English and Amharic, at 1366×768, 1024×768 and 200% zoom, and on paper.
- **How:** it replays recorded API answers, so it needs no server or database while comparing. It runs the same
  on Windows, Linux and macOS.
- **What should differ:** T1 and T2 must show no difference. From T3 on, list each difference in the PR for review.

**1. Record once** (and again when the screens' data should change). Start the production stack from empty volumes,
as for the E2E journeys ([development.md](development.md)). Then run:

```bash
npm run visual:record
```

The journeys fill the installation. Then every page is visited in both languages: the menu pages, plus one detail
page of each kind linked from them (a receipt, a label, a product…). The answers are saved in
`e2e/visual/.recording/`, which is git-ignored because it holds the installation's data.

**2. Baseline from `main`:**

```bash
git checkout main
```

```bash
npm run build --workspace=apps/web
```

```bash
npm run visual -- --update-snapshots
```

**3. Compare your branch:**

```bash
git checkout your-branch
```

```bash
npm run build --workspace=apps/web
```

```bash
npm run visual
```

A difference fails its test. The report shows each page before, after and the difference:

```bash
npx playwright show-report playwright-report/visual
```

The baseline is kept in `e2e/visual/.baseline/` (git-ignored). Font rendering differs between operating systems,
so compare on the computer that took the baseline.

## 7. Adding or migrating a screen

1. Build it from `components/ui` and utilities; no hand-written classes.
2. Keep every label, role and keyboard shortcut the tests and users rely on. Nothing may add a click or a key
   at the counter.
3. Check it in English and in Amharic, at 1366×768 and at 200% zoom, and print it if it prints.
4. Add nothing to `styles/base.css` for one screen: it is for what every page shares.
5. Run `npm run lint`, `npm run test:web`, `npm run build`, `npm run check:css` and the screenshot comparison. List
   the differences in the PR.
