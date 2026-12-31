import { ArrowLeft } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Link } from 'react-router';
import { focusRing, type SpacingClass } from './styles.js';

/** The content area of a page: up to 1440 px wide, with the page's padding. */
export function PageContainer({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-content px-4 py-6 sm:px-6">{children}</div>;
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
      <div className="min-w-0">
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

/** A page's filters: labels above, in a grid that narrows to one column, with an optional line on what is shown. */
export function FilterBar({ label, summary, children }: { label: string; summary?: ReactNode; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="mb-6 rounded-lg border border-border bg-surface p-4 shadow-card">
      <div className="grid items-end gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">{children}</div>
      {summary && <p className="mt-3 mb-0 text-small text-text-muted">{summary}</p>}
    </div>
  );
}
