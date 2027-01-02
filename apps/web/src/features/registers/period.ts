import { pnlPeriodRange, type PnlPeriodChoice } from '@pms/shared';
import { useSearchParams } from 'react-router';
import { useReportPeriod, type ReportPeriodState } from '../../components/ReportPeriod.js';
import { pageSizeOf, type PageSize } from '../../components/ui/index.js';
import { today } from '../../lib/dates.js';

/**
 * A register's filters, kept in the address so a register can be bookmarked and Back returns to it: each is a
 * search parameter, absent when not chosen (the API then reads its default: this month to today). So are the page and
 * its size (#222); a new filter or size starts again at the first page.
 */
export function useRegisterFilters<K extends string>(keys: readonly K[], defaultPageSize: PageSize = 50) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(keys.map((key) => [key, params.get(key) ?? undefined])) as Record<
    K,
    string | undefined
  >;
  const set = (changes: Partial<Record<K | 'page' | 'size', string | null>>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes) as [string, string | null | undefined][]) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        if (!('page' in changes)) next.delete('page');
        return next;
      },
      { replace: true },
    );
  const page = Number(params.get('page') ?? '1') || 1;
  const pageSize = pageSizeOf(params.get('size'), defaultPageSize);
  return { values, set, page, pageSize };
}

/**
 * A register's period (#140): the shared period choice, read from and written to the address as its first and last
 * day, so a bookmark opens the same period. A register is read up to today, so a period that runs on is cut there.
 */
export function useRegisterPeriod(
  values: { from?: string | undefined; to?: string | undefined },
  set: (changes: { from: string; to: string }) => void,
): { period: ReportPeriodState; from: string | undefined; to: string | undefined } {
  const period = useReportPeriod(
    values.from && values.to ? { kind: 'range', from: values.from, to: values.to } : undefined,
  );
  const upToToday = (range: { from: string; to: string }) => {
    const last = today();
    return { from: range.from, to: range.to > last ? last : range.to };
  };
  const setChoice = (choice: PnlPeriodChoice) => {
    period.setChoice(choice);
    if (choice.kind !== 'range' || (choice.from && choice.to && choice.from <= choice.to)) {
      set(upToToday(pnlPeriodRange(choice)));
    }
  };
  const range = period.query ? upToToday(period.query) : { from: values.from, to: values.to };
  return { period: { ...period, setChoice }, ...range };
}
