import {
  ethiopianFiscalYear,
  parseIsoDate,
  pnlPeriodRange,
  toEthiopian,
  type PnlPeriodChoice,
  type PnlScope,
} from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { monthNames, today } from '../lib/dates.js';
import { DateField } from './DateField.js';
import { useCalendar } from './useCalendar.js';

type Calendar = 'ethiopian' | 'gregorian';

function thisMonth(calendar: Calendar): PnlPeriodChoice {
  const { year, month } = calendar === 'ethiopian' ? toEthiopian(today()) : parseIsoDate(today());
  return { kind: 'month', calendar, year, month };
}

/** A period a report covers, chosen as a day, a month in either calendar, an Ethiopian fiscal year or a range. */
export interface ReportPeriodState {
  choice: PnlPeriodChoice;
  scope: PnlScope;
  /** The first and last day and the scope; null while a range is not complete. */
  query: { from: string; to: string; scope: PnlScope } | null;
  setChoice: (choice: PnlPeriodChoice) => void;
  setScope: (scope: PnlScope) => void;
}

/**
 * The report's period, this month in the user's calendar to begin with (or the choice given), for the signed-in
 * branch.
 */
export function useReportPeriod(initial?: PnlPeriodChoice): ReportPeriodState {
  const calendar = useCalendar();
  const [choice, setChoice] = useState<PnlPeriodChoice>(() => initial ?? thisMonth(calendar));
  const [scope, setScope] = useState<PnlScope>('branch');
  const complete = choice.kind !== 'range' || (choice.from !== '' && choice.to !== '' && choice.from <= choice.to);
  return { choice, scope, query: complete ? { ...pnlPeriodRange(choice), scope } : null, setChoice, setScope };
}

/**
 * The period fields every report shares (#135): the kind of period, then a day, a month and year in either calendar,
 * a fiscal year (from Hamle 1) or a first and last day; and this branch or all branches, when the reader may see
 * them. `onChange` is told of every change, so a page can close what was opened for the old period.
 */
export function ReportPeriodFields({
  period,
  branchCode,
  scopes = true,
  onChange,
  children,
}: {
  period: ReportPeriodState;
  branchCode: string;
  scopes?: boolean;
  onChange?: () => void;
  children?: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const calendar = useCalendar();
  const { choice } = period;
  const months = choice.kind === 'month' ? monthNames(choice.calendar, i18n.language === 'am' ? 'am' : 'en') : [];
  const choose = (next: PnlPeriodChoice) => {
    onChange?.();
    period.setChoice(next);
  };
  const setKind = (kind: PnlPeriodChoice['kind']) => {
    if (kind === 'day') choose({ kind, day: today() });
    else if (kind === 'month') choose(thisMonth(calendar));
    else if (kind === 'fiscal_year') choose({ kind, year: ethiopianFiscalYear(today()).year });
    else choose({ kind, ...pnlPeriodRange(choice) });
  };
  const year = (value: string, apply: (year: number) => void) => {
    const n = Number(value);
    if (Number.isInteger(n) && n >= 1900 && n <= 2200) apply(n);
  };
  return (
    <div className="filters no-print" role="search" aria-label={t('report.filters')}>
      <label>
        {t('report.period')}
        <select value={choice.kind} onChange={(event) => setKind(event.target.value as PnlPeriodChoice['kind'])}>
          {(['day', 'month', 'fiscal_year', 'range'] as const).map((kind) => (
            <option key={kind} value={kind}>
              {t(`report.periods.${kind}`)}
            </option>
          ))}
        </select>
      </label>
      {choice.kind === 'day' && (
        <DateField label={t('report.day')} value={choice.day} onChange={(day) => day && choose({ ...choice, day })} />
      )}
      {choice.kind === 'month' && (
        <>
          <label>
            {t('report.calendar')}
            <select value={choice.calendar} onChange={(event) => choose(thisMonth(event.target.value as Calendar))}>
              <option value="ethiopian">{t('tax.calendars.ethiopian')}</option>
              <option value="gregorian">{t('tax.calendars.gregorian')}</option>
            </select>
          </label>
          <label>
            {t('report.month')}
            <select value={choice.month} onChange={(event) => choose({ ...choice, month: Number(event.target.value) })}>
              {months.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('report.year')}
            <input
              type="number"
              value={choice.year}
              onChange={(event) => year(event.target.value, (n) => choose({ ...choice, year: n }))}
            />
          </label>
        </>
      )}
      {choice.kind === 'fiscal_year' && (
        <label>
          {t('report.fiscalYear')}
          <input
            type="number"
            value={choice.year}
            onChange={(event) => year(event.target.value, (n) => choose({ ...choice, year: n }))}
          />
        </label>
      )}
      {choice.kind === 'range' && (
        <>
          <DateField
            label={t('report.from')}
            value={choice.from || null}
            onChange={(from) => choose({ ...choice, from: from ?? '' })}
          />
          <DateField
            label={t('report.to')}
            value={choice.to || null}
            onChange={(to) => choose({ ...choice, to: to ?? '' })}
          />
        </>
      )}
      {scopes && (
        <label>
          {t('report.scope')}
          <select
            value={period.scope}
            onChange={(event) => {
              onChange?.();
              period.setScope(event.target.value as PnlScope);
            }}
          >
            <option value="branch">{t('report.scopes.branch', { code: branchCode })}</option>
            <option value="all">{t('report.scopes.all')}</option>
          </select>
        </label>
      )}
      {children}
    </div>
  );
}
