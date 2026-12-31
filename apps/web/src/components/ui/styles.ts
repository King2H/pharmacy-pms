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

/** For outer spacing only: a component's own look can't be changed from outside it. */
type Side = 'm' | 'mt' | 'mb' | 'my' | 'mx' | 'ms' | 'me';
export type SpacingClass = `${Side}-${string}` | `${Side}-${string} ${Side}-${string}`;

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
