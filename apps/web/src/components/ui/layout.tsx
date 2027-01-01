import { ArrowLeft } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Link } from 'react-router';
import { focusRing, type SpacingClass } from './styles.js';

/**
 * The content area of a page: up to 1440 px wide. The padding around it is the shell's, the same on every page
 * while unmigrated pages remain (docs/web-styling.md).
 */
export function PageContainer({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-content">{children}</div>;
}

/** A page's key figures in a row, before its detail. Each figure is a term and its value, read out together. */
export function SummaryStrip({ items }: { items: readonly { label: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className="mt-0 mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item, index) => (
        <div key={index} className="rounded-lg border border-border bg-surface px-4 py-3 shadow-card">
          <dt className="text-small text-text-muted">{item.label}</dt>
          <dd className="m-0 mt-1 text-section font-semibold text-text tabular-nums">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A document's facts as terms and values (supplier, dates, amounts), one row each: the term beside its value on wide
 * screens, above it on narrow ones. Rows given as false or null are left out, so a page can list optional facts inline.
 */
export function DetailList({
  items,
  label,
}: {
  items: readonly ({ label: ReactNode; value: ReactNode } | false | null | undefined)[];
  /** A name for the list when the page holds more than one. */
  label?: string;
}) {
  return (
    <dl aria-label={label} className="mt-0 mb-6 rounded-lg border border-border bg-surface px-4 shadow-card">
      {items.map(
        (item, index) =>
          item && (
            <div
              key={index}
              className="grid gap-1 border-0 border-b border-solid border-border py-2 last:border-b-0 sm:grid-cols-[14rem_1fr] sm:gap-4"
            >
              <dt className="text-body font-semibold text-text">{item.label}</dt>
              <dd className="m-0 text-body text-text">{item.value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** The page's only h1, with an optional description, back link and actions (which wrap below on narrow screens). */
export function PageHeader({
  title,
  description,
  back,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-[1_1_8rem]">
        {back && (
          <Link
            to={back.to}
            className={`mb-2 inline-flex min-h-control items-center gap-1 rounded text-body text-link ${focusRing}`}
          >
            <ArrowLeft aria-hidden="true" size={18} />
            <span>{back.label}</span>
          </Link>
        )}
        <h1 className="m-0 text-title font-semibold text-text">{title}</h1>
        {description && <p className="mt-1 mb-0 text-body text-text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** The one card: a section named by its heading. */
export function Card({
  title,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: SpacingClass;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={title ? id : undefined}
      className={`rounded-lg border border-border bg-surface p-4 shadow-card sm:p-6 ${className ?? ''}`}
    >
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && (
            <h2 id={id} className="m-0 text-section font-semibold text-text">
              {title}
            </h2>
          )}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * A page's filters: labels above, in a grid that narrows to one column, with an optional line on what is shown.
 * Filters are for the screen: they are not printed.
 */
const filterAlign = { controls: 'items-end', labels: 'items-start' } as const;

export function FilterBar({
  label,
  role = 'group',
  summary,
  align = 'controls',
  children,
}: {
  /** Names the group; a page whose filters are plainly its own may leave it out. */
  label?: string;
  /**
   * "controls" lines the fields up by their boxes' bottom edge, which suits date fields (their day, month and year
   * labels make them taller). "labels" lines them up by their labels, so a hint below one field does not lift it
   * above the others; a button or checkbox then needs `besideFields`.
   */
  align?: 'controls' | 'labels';
  /** "search" when the filters choose what a report or list finds. */
  role?: 'group' | 'search';
  summary?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role={label ? role : undefined}
      aria-label={label}
      className="mb-6 rounded-lg border border-border bg-surface p-4 shadow-card print:hidden"
    >
      <div className={`grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 ${filterAlign[align]}`}>{children}</div>
      {summary && <p className="mt-3 mb-0 text-small text-text-muted">{summary}</p>}
    </div>
  );
}
