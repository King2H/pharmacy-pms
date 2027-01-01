/**
 * Class strings shared by the design-system components (#195, docs/web-styling.md). Always whole class names, never
 * built from pieces: Tailwind finds the classes it must generate by reading the source.
 *
 * Tailwind's reset is left out while the legacy stylesheet exists, so the legacy element rules (button, input,
 * select, th, td) still reach these elements. Every component therefore sets each property those rules set: border,
 * padding, radius, background, colour, minimum height. Utilities sit in a later layer and always win.
 */

/** Every interactive element: a 3 px focus ring, as on the legacy screens. */
export const focusRing = 'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus';

/** Text inputs, selects and text areas. */
export const control = [
  'block w-full min-h-control m-0 rounded border border-border-strong bg-surface px-3 py-2',
  'font-sans text-body text-text',
  'disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:border-danger',
  focusRing,
].join(' ');

/** A file input: the control's box, with the browser's "choose file" button drawn as a secondary button. */
export const fileControl = [
  'block w-full min-h-control m-0 rounded border border-border-strong bg-surface px-3 py-2',
  'font-sans text-body text-text',
  'file:me-3 file:cursor-pointer file:rounded-sm file:border file:border-solid file:border-border-strong',
  'file:bg-surface-subtle file:px-3 file:py-1 file:font-sans file:text-body file:text-text',
  'disabled:cursor-not-allowed disabled:opacity-55',
  focusRing,
].join(' ');

/** A form field's parts: the stack, its label above the control, the hint and the error below it. */
export const fieldStack = 'm-0 flex min-w-0 flex-col gap-1';
export const fieldLabel = 'text-body font-semibold text-text';
export const fieldHint = 'm-0 text-small text-text-muted';
/** A button, checkbox or text beside labelled fields: dropped by a label's height, centred on the controls. */
export const besideFields = 'box-content flex min-h-control items-center gap-2 pt-7';
export const fieldError = 'm-0 text-small font-medium text-danger';

/** Search results offered as buttons under a search box (the product and customer pickers): one full-width row each. */
export const pickList = 'm-0 mt-1 flex list-none flex-col gap-1 p-0';
export const pickOption = `m-0 flex min-h-control w-full cursor-pointer flex-wrap items-center gap-x-2 rounded border border-border bg-surface px-3 py-2 text-left font-sans text-body text-text hover:bg-surface-subtle ${focusRing}`;

/** A link in running text or a table cell. */
export const textLink = `rounded text-link underline ${focusRing}`;

/** A button that reads as a link: a table row's name or figure that opens what is behind it. */
export const linkButton = `m-0 min-h-0 cursor-pointer rounded border-0 bg-transparent p-0 text-left text-data font-medium text-link underline ${focusRing}`;

/** A table inside a card that already has its heading (a report row's documents). */
export const innerTable = 'w-full border-collapse bg-surface text-data text-text';

/** For outer spacing only: a component's own look can't be changed from outside it. */
type Side = 'm' | 'mt' | 'mb' | 'my' | 'mx' | 'ms' | 'me';
export type SpacingClass = `${Side}-${string}` | `${Side}-${string} ${Side}-${string}`;

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/** A form shown on a page beside other content: a card of its own. */
export const formPanel = 'mb-6 rounded-lg border border-border bg-surface p-4 shadow-card sm:p-6';

/** A form's fields, two to a row on wide screens. */
export const formGrid = 'grid gap-4 sm:grid-cols-2';

/** A form's buttons, after its fields. */
export const formActions = 'mt-6 flex flex-wrap items-center gap-2';

/** What the server refused, at the top of a form: read out as soon as it shows (role="alert"). */
export const formAlert =
  'mt-0 mb-4 rounded-lg border border-danger bg-danger-subtle px-4 py-3 text-body font-medium text-danger-strong';

/** A section's heading where no table or card carries it, as over an empty state. */
export const sectionHeading = 'mt-0 mb-3 text-section font-semibold text-text';

/** A group of a form's fields under its legend, as a card of its own. */
export const fieldset =
  'm-0 flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-4 shadow-card sm:p-6';
export const legend = 'px-1 text-section font-semibold text-text';

/** A one-time password or key, read aloud or copied by hand: large, spaced and selected whole with one click. */
export const secretCode = 'font-mono text-title tracking-[0.08em] select-all';

/** The signed-out screens (sign-in, lock, password, two-step): one card in the middle of the window. */
export const authScreen = 'grid min-h-screen place-items-center p-4';
export const authCard =
  'm-0 flex w-full max-w-[420px] flex-col gap-3 rounded-lg border border-border bg-surface p-6 shadow-card';
export const authTitle = 'm-0 text-title font-semibold text-text';

/** One alert in a list of them (stock alerts, system problems): its edge says how serious it is. */
export const alertItem =
  'mb-2 flex items-center gap-3 rounded border border-l-4 border-solid border-border bg-surface px-3 py-2.5 text-body';
export const alertEdge = {
  critical: 'border-l-danger',
  warning: 'border-l-danger',
  info: 'border-l-focus',
} as const;
