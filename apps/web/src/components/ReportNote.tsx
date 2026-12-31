import { Info } from 'lucide-react';
import type { ReactNode } from 'react';

/** A line under a report's table: what its figures leave out, or what else counts. */
export function ReportNote({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-0 mb-6 flex items-start gap-2 text-small text-text-muted">
      <Info aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
