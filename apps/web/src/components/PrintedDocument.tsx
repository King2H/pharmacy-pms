import { type ReactNode, type TdHTMLAttributes, type ThHTMLAttributes } from 'react';
import { focusRing } from './ui/styles.js';

/*
 * Printed documents (day close, the registers, the purchase order, the disposal and supplier return records, #195 T5):
 * on screen they look like the rest of the app, on A4 they keep the layout they have always printed with: plain
 * tables with thin grey rules, the browser's own heading sizes and a title of 1.4rem. Every `print:` class below
 * restores one property of that layout, so the paper copy does not change when the screen does.
 */

/** The document's title: 1.4rem and bold on paper. Standing alone, it takes `mt-0 mb-4` on screen. */
export const documentTitle =
  'min-w-0 text-title font-semibold text-text print:mt-0 print:mb-[0.67em] print:text-[1.4rem] print:leading-[1.5] print:[font-weight:bold]';

/** The title row: the document's name and its actions (Print), which never print. */
export function DocumentHeader({ id, title, actions }: { id: string; title: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-4 print:mb-0 print:flex-nowrap print:items-center">
      <h1 id={id} className={`m-0 ${documentTitle}`}>
        {title}
      </h1>
      {actions && <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div>}
    </div>
  );
}

/** A section's heading: the browser's h2 on paper. */
export const documentHeading =
  'mt-6 mb-3 text-section font-semibold text-text print:my-[0.83em] print:text-[1.5em] print:leading-[1.5] print:[font-weight:bold]';

/** A paragraph of the document: quiet text keeps its colour on paper too. */
export const documentText = 'my-3 text-body text-text print:my-4';
export const documentQuiet = 'my-3 text-body text-text-muted print:my-4';

/** Label and value pairs (totals, balances): a card on screen, ruled lines on paper. */
export function DocumentDetails({ items }: { items: ({ label: ReactNode; value: ReactNode } | false)[] }) {
  return (
    <dl className="mt-0 mb-6 rounded-lg border border-border bg-surface px-4 shadow-card print:my-4 print:rounded-none print:border-0 print:bg-transparent print:px-0 print:shadow-none">
      {items
        .filter((item) => item !== false)
        .map((item, index) => (
          <div
            key={index}
            className="grid gap-1 border-0 border-b border-solid border-border py-2 last:border-b-0 sm:grid-cols-[14rem_1fr] sm:gap-4 print:grid-cols-[14rem_1fr] print:gap-4 print:py-[0.35rem] print:last:border-b"
          >
            <dt className="text-body font-semibold text-text print:font-semibold">{item.label}</dt>
            <dd className="m-0 text-body text-text">{item.value}</dd>
          </div>
        ))}
    </dl>
  );
}

/**
 * A table of the document. On screen it is a card that scrolls sideways on its own, named by `labelledBy` (or
 * `label`) and then focusable, as `Table` is; on paper it is the plain ruled table, full width. `inRegion` is for a
 * table whose section is already the region of that name (a product's page of the controlled register).
 */
export function DocumentTable({
  labelledBy,
  label,
  inRegion = false,
  children,
}: {
  labelledBy?: string;
  label?: string;
  inRegion?: boolean;
  children: ReactNode;
}) {
  const named = labelledBy ? { 'aria-labelledby': labelledBy } : label ? { 'aria-label': label } : {};
  const region = (labelledBy || label) && !inRegion ? { role: 'region', tabIndex: 0, ...named } : {};
  return (
    <div
      className={`mb-6 overflow-x-auto rounded-lg border border-border bg-surface shadow-card print:mb-0 print:overflow-visible print:rounded-none print:border-0 print:shadow-none ${focusRing}`}
      {...region}
    >
      <table className="w-full border-collapse bg-surface text-data text-text print:text-body" {...named}>
        {children}
      </table>
    </div>
  );
}

const cell =
  'border-0 border-b border-solid border-border px-4 py-2 align-top print:border print:border-[#999] print:px-[0.4rem] print:py-[0.2rem]';
const alignment = (numeric: boolean) =>
  numeric ? 'text-right tabular-nums whitespace-nowrap print:whitespace-normal' : 'text-left';

/** A column heading, or with `scope="row"` a row's heading (bold on paper, as the browser draws it). */
export function DocumentTh({
  numeric = false,
  scope = 'col',
  ...th
}: ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  const look =
    scope === 'row'
      ? 'bg-transparent text-data font-medium text-text print:text-body print:[font-weight:bold]'
      : 'bg-surface-subtle text-small font-semibold text-text-muted print:bg-transparent print:text-body print:[font-weight:bold] print:text-text';
  return <th scope={scope} className={`${cell} ${look} ${alignment(numeric)}`} {...th} />;
}

/** A cell. `signature` leaves room for a witness to sign by hand, on screen and on paper. */
export function DocumentTd({
  numeric = false,
  signature = false,
  ...td
}: Omit<TdHTMLAttributes<HTMLTableCellElement>, 'className'> & { numeric?: boolean; signature?: boolean }) {
  return <td className={`${cell} ${alignment(numeric)} ${signature ? 'h-10' : ''}`} {...td} />;
}

/** A total row at the foot of a table: a heavier rule above it on screen. */
export const documentTotalRow =
  'border-0 border-t-2 border-solid border-border-strong font-semibold print:border-t-0 print:font-normal';

/** Lines for signing by hand at the foot of a document, spread across the page. */
export const documentSignatures = 'mt-12 flex justify-between';

/** A list in a table cell (the medicines of a dispensing): no bullets. */
export const plainList = 'm-0 list-none p-0';
