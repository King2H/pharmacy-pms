import { CircleCheck, Inbox, Info, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tone } from './styles.js';

const badgeTones: Record<Tone, string> = {
  neutral: 'border-border bg-surface-subtle text-text',
  info: 'border-info bg-info-subtle text-info',
  success: 'border-success bg-success-subtle text-success',
  warning: 'border-warning bg-warning-subtle text-warning',
  danger: 'border-danger bg-danger-subtle text-danger',
};

/** A short status in words. The colour only repeats what the text says. */
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-sm border px-2 py-0.5 text-small font-medium whitespace-nowrap ${badgeTones[tone]}`}
    >
      {children}
    </span>
  );
}

export type NoticeTone = 'info' | 'success' | 'warning' | 'critical';

const notices: Record<NoticeTone, { icon: LucideIcon; className: string }> = {
  info: { icon: Info, className: 'border-info bg-info-subtle text-info' },
  success: { icon: CircleCheck, className: 'border-success bg-success-subtle text-success' },
  warning: { icon: TriangleAlert, className: 'border-warning bg-warning-subtle text-warning' },
  critical: { icon: OctagonAlert, className: 'border-danger bg-danger-subtle text-danger-strong' },
};

/**
 * A message about the page or the system. Critical notices are alerts, read out at once; the others are status
 * messages, read out when the reader is free. A standing note that is part of the page (a report that is not a
 * statutory statement, say) is a `note`, which is not read out on its own. When the line gets short (a narrow
 * window, 200% zoom), the action moves below the text instead of squeezing it.
 */
export function Notice({
  tone = 'info',
  standing = false,
  title,
  children,
  action,
}: {
  tone?: NoticeTone;
  standing?: boolean;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const { icon: Icon, className } = notices[tone];
  return (
    <div
      role={standing ? 'note' : tone === 'critical' ? 'alert' : 'status'}
      className={`mb-4 flex flex-wrap items-start gap-3 rounded-lg border px-4 py-3 text-body ${className}`}
    >
      <Icon aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
      <div className="min-w-0 grow basis-64 text-text">
        {title && <p className="m-0 font-semibold">{title}</p>}
        {children && <div className="m-0">{children}</div>}
      </div>
      {action && <div className="min-w-0 max-w-full">{action}</div>}
    </div>
  );
}

/** What a list or report shows when there is nothing in it, and what the reader can do about it. */
export function EmptyState({
  icon: Icon = Inbox,
  message,
  hint,
}: {
  icon?: LucideIcon;
  message: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <Icon aria-hidden="true" size={32} className="text-text-muted" />
      <p className="m-0 text-body font-medium text-text">{message}</p>
      {hint && <p className="m-0 text-small text-text-muted">{hint}</p>}
    </div>
  );
}

/** The waiting message while data loads. */
export function Loading({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <p role="status" className="my-4 text-body text-text-muted">
      {label ?? t('common.loading')}
    </p>
  );
}
