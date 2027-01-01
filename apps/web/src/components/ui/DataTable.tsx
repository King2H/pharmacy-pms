import { useId, type ReactNode, type TdHTMLAttributes, type ThHTMLAttributes } from 'react';
import { focusRing } from './styles.js';

/**
 * A semantic table in a card. Its caption is the visible heading, which names both the table and its scrolling area. When the table is wider than the screen it scrolls
 * sideways inside the card, and the scrolling area takes keyboard focus so it can be scrolled without a mouse.
 * A table that the page's own heading already names has no caption: give it a `label` instead (or a hidden
 * `<caption>` among its children). Pages write their own rows: many hold inputs and row actions, so this is not a data grid.
 */
export function Table({
  caption,
  label,
  labelledBy,
  describedBy,
  actions,
  children,
}: {
  caption?: ReactNode;
  label?: string;
  /** The id of a heading already on the page that names the table, such as a form section's. */
  labelledBy?: string;
  /** The id of a note that explains the figures, such as how invoices are aged. */
  describedBy?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const named = caption
    ? { 'aria-labelledby': id }
    : labelledBy
      ? { 'aria-labelledby': labelledBy }
      : label
        ? { 'aria-label': label }
        : {};
  const scrolls = caption || labelledBy || label ? { role: 'region', tabIndex: 0, ...named } : {};
  return (
    <div className="mb-6 rounded-lg border border-border bg-surface shadow-card">
      {(caption || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
          {caption && (
            <h2 id={id} className="m-0 text-section font-semibold text-text">
              {caption}
            </h2>
          )}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div
        {...scrolls}
        className={`overflow-x-auto ${caption || actions ? 'mt-2 rounded-b-lg' : 'rounded-lg'} ${focusRing}`}
      >
        <table
          {...named}
          aria-describedby={describedBy}
          className="w-full border-collapse bg-surface text-data text-text"
        >
          {children}
        </table>
      </div>
    </div>
  );
}

const cell = 'border-0 border-b border-solid border-border px-4 py-2 align-top';

/** A column or row header. Numeric columns are right-aligned, like their cells; a row header reads as its row's name. */
export function Th({
  numeric = false,
  scope = 'col',
  children,
  ...th
}: Omit<ThHTMLAttributes<HTMLTableCellElement>, 'className' | 'style'> & { numeric?: boolean; children?: ReactNode }) {
  const rowHeader = scope === 'row';
  return (
    <th
      scope={scope}
      className={`${cell} ${rowHeader ? 'bg-transparent text-data font-medium text-text' : 'bg-surface-subtle text-small font-semibold text-text-muted'} ${numeric ? 'text-right' : 'text-left'}`}
      {...th}
    >
      {children}
    </th>
  );
}

/** A cell. Numbers line up by digit (tabular figures) and to the right. */
export function Td({
  numeric = false,
  children,
  ...td
}: Omit<TdHTMLAttributes<HTMLTableCellElement>, 'className' | 'style'> & { numeric?: boolean; children?: ReactNode }) {
  return (
    <td className={`${cell} ${numeric ? 'text-right tabular-nums whitespace-nowrap' : 'text-left'}`} {...td}>
      {children}
    </td>
  );
}

/** The totals row, at the foot of the table. */
export function TotalRow({ children }: { children: ReactNode }) {
  return <tr className="border-0 border-t-2 border-solid border-border-strong font-semibold">{children}</tr>;
}
