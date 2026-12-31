# Accessibility and walkthrough metrics

Phase 3 QA, CA-09 (#173). This records what was checked on the core screens, how, what was found and fixed, what
was accepted, what is still open, and how many steps the everyday tasks take.

Target: WCAG 2.2 level AA, in English and Amharic.

## How it is checked

E2E journey `e2e/journeys/03-accessibility.spec.ts` runs on every PR (CI E2E job, the production images). It
signs in once per language and goes through the ten core screens:

| # | Screen | Address |
|---|---|---|
| 1 | Sign-in | `/login` |
| 2 | Two-step code | `/login`, second step |
| 3 | Home | `/` |
| 4 | Counter, with a sale in progress | `/counter`, one line added |
| 5 | Product list | `/products` |
| 6 | Product form | `/products/new` |
| 7 | Goods receipt form | `/goods-receipts/new` |
| 8 | New prescription | `/prescriptions/new` |
| 9 | New dispensing order | `/dispensing-orders/new` |
| 10 | Day close | `/day-close` |

On each screen, in `am` and in `en`, it checks:

- **axe-core** (`@axe-core/playwright`) with the WCAG 2.0, 2.1 and 2.2 A and AA rules. A serious or critical
  finding fails the run. Axe must have passed more than ten rules, so an empty page cannot pass silently.
- **Contrast that axe could not decide** (text under the fixed top bar, or below the fold): scrolled into view and
  measured again. Text below the minimum fails the run.
- **Focus visible** (2.4.7): fifteen presses of Tab from the top of the page. Every control reached must
  show an outline or a ring.
- **Reflow** (1.4.10): the window is narrowed to 320 CSS pixels (1280 pixels at 400% zoom). The page must not
  scroll sideways; a data table may scroll inside its own box.
- **Language of the page** (3.1.1): `<html lang>` is `am` or `en`, the language on screen.

On the product form it also sends the form empty (3.3.1, 3.3.3). The cursor must land on the first field in
error, marked `aria-invalid`, with its message as the field's accessible description, so a screen reader reads
the message.

Each run attaches `axe <language> <screen>.json` to the test (in `test-results/`), with the passed count, the
findings, what axe left for review, the remeasured contrast, the focus result and the reflow result.

## Results (run of 27 December 2026, on the production images)

| Check | am | en |
|---|---|---|
| axe findings, any impact | 0 on all 10 screens | 0 on all 10 screens |
| Contrast remeasured | all pass | all pass |
| Focus visible (controls reached / without an indicator) | 13–15 / 0 on every screen | 13–15 / 0 on every screen |
| Sideways scrolling at 320 pixels | none | none |
| `lang` attribute | `am` on every screen | `en` on every screen |
| Empty product form: cursor on the field, message read | yes | yes |

Contrast that axe had to remeasure, all passing: the counter's pay panel title, the day close section headings
and text, the goods receipt form's hint, and the prescription's items heading.

The palette in use (`apps/web/src/styles/legacy.css`; the design tokens of #195 are in `styles/theme.css`), computed contrast ratios (AA needs 4.5 for text, 3 for focus rings and
large text):

| Pair | Ratio |
|---|---|
| Text `#1c2430` on the page `#f6f7f8` | 14.56 |
| Muted text `#5b6573` on the page `#f6f7f8` (on white: 5.91) | 5.51 |
| Primary `#0b6e4f` on the page | 5.83 |
| White on primary (buttons, the current menu item) | 6.25 |
| Danger `#b3261e` on the page | 6.09 |
| Focus ring `#1a5fb4` on the page | 5.86 |

## Found and fixed

| Finding | WCAG | Fix |
|---|---|---|
| At the two-step code, choosing the other language switched back at once: the session's saved language was applied again on every render. | 3.1.1, and it blocked an Amharic sign-in | `apps/web/src/app/SessionGate.tsx` applies the saved language only when it first arrives or changes. Regression test: `features/auth/twoStep.test.tsx`. |
| The counter's keys hint had an `aria-label` on a plain paragraph, which is not announced (axe: `aria-prohibited-attr`). | 4.1.2 | The hint is a `role="note"` with its label. |
| At 320 pixels (400% zoom), or 200% on a small screen, every signed-in page scrolled sideways: the menu kept its 220-pixel column. On the counter, the sale's table widened the whole page. | 1.4.10 | Below 40rem the shell is one column: the top bar wraps, the menu sits above the page. The counter's table scrolls in its own box (`.scroll-x`). |
| On the product list at 320 pixels, the search box and its button ran past the window (seen in CI, whose fonts are a little wider). | 1.4.10 | The search form wraps: the box narrows and the button moves below it. |

## Accepted

| Item | Why |
|---|---|
| Axe asks for review of the counter's remove button: it shows "×", its accessible name is "Remove Panadol" (`label-content-name-mismatch`). | WCAG 2.5.3 (label in name) applies to text labels. "×" is a symbol, not a word a speech user would say, and the name says which line it removes. |

## Not checked, or checked only in part

These are not marked as done. They need a person, a screen reader or a real device.

- **Focus order** (2.4.3). The code has no positive `tabindex`, so the order follows the page, and the skip link
  comes first. Nobody has yet tabbed through each screen to confirm that the order makes sense.
- **Keyboard-only use** (2.1.1). Measured only for the counter sale (journey 02, no mouse) and for the controls
  that Tab reaches above. Receiving goods, a prescription, verification and day close have not been done with no
  mouse at all.
- **Screen readers.** Not tried with NVDA or JAWS, in English or Amharic. Whether an Amharic voice reads the
  Amharic screens well is unknown.
- **Real 200% zoom** in Chrome and Edge on the counter PC's screen. The 320-pixel check stands in for it.
- **Printed documents** (receipts, labels, reports) are out of scope for this check.
- **Usability test with real staff** (Approval §13.3): owner, at the pilot.

## Walkthrough metrics

Counted by journeys 02 and 04 (`e2e/support/steps.ts`) on every run, attached as `steps <task>.json`.

How the steps are counted:

- **Clicks**: mouse clicks. A press of Enter or Space on a button is a key, not a click.
- **Keys**: command keys, such as Enter, Tab, Escape, the arrows and F1–F12. Typing letters and digits is not
  counted here.
- **Field entries**: typing into a text field. Moving to another field, or pressing a command key, starts a new
  entry. Ticking a box is a click.

| Task | Clicks | Keys | Field entries | How |
|---|---|---|---|---|
| Three-item cash sale | 0 | 6 | 4 | By keyboard: a strip scanned (the scanner types its Enter too), tablets by the product code. |
| Receive goods | 4 | 1 | 7 | One product line, without a purchase order; the supplier found by search. |
| Prepare a dispensing order | 2 | 1 | 3 | From the prescription, found by the patient's name; one product. |
| Verify a dispensing order | 3 | 0 | 0 | From the list of open orders; no counselling note. |
| Take payment for a dispensing order | 2 | 2 | 0 | Cash, the exact amount. |
| Close the day | 3 | 0 | 0 | From the menu, once the shift is counted. |

Dispensing a prescription, from preparation to payment, takes 7 clicks, 3 keys and 3 field entries over three
screens and two people. The time a test takes is in each file too. It is the robot's time, not a person's, so it
is not a target.

These are a baseline. The pilot's usability test measures what real staff need.
