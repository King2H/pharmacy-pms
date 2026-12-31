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
import { Field, FilterBar, Input, Select } from './ui/index.js';
import { useCalendar } from './useCalendar.js';

type Calendar = 'ethiopian' | 'gregorian';

function thisMonth(calendar: Calendar): PnlPeriodChoice {
  const { year, month } = calendar === 'ethiopian' ? toEthiopian(today()) : parseIsoDate(today());
  return { kind: 'month', calendar, year, month };
}

/**
 * A year typed in full. What is typed stays in the field while it is not yet a year (cleared, or "20" on the way to
 * "2026"); the period changes only once it is one, and leaving the field shows the period's year again.
 */
function YearInput({ value, onChange }: { value: number; onChange: (year: number) => void }) {
  const [text, setText] = useState(String(value));
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(String(value));
  }
  return (
    <Input
      type="number"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        const n = Number(event.target.value);
        if (event.target.value !== '' && Number.isInteger(n) && n >= 1900 && n <= 2200) onChange(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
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
  summary,
  children,
}: {
  period: ReportPeriodState;
  branchCode: string;
  scopes?: boolean;
  onChange?: () => void;
  /** A line under the fields on what the report shows. */
  summary?: React.ReactNode;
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
  return (
    <FilterBar role="search" label={t('report.filters')} summary={summary}>
      <Field label={t('report.period')}>
        <Select value={choice.kind} onChange={(event) => setKind(event.target.value as PnlPeriodChoice['kind'])}>
          {(['day', 'month', 'fiscal_year', 'range'] as const).map((kind) => (
            <option key={kind} value={kind}>
              {t(`report.periods.${kind}`)}
            </option>
          ))}
        </Select>
      </Field>
      {choice.kind === 'day' && (
        <DateField label={t('report.day')} value={choice.day} onChange={(day) => day && choose({ ...choice, day })} />
      )}
      {choice.kind === 'month' && (
        <>
          <Field label={t('report.calendar')}>
            <Select value={choice.calendar} onChange={(event) => choose(thisMonth(event.target.value as Calendar))}>
              <option value="ethiopian">{t('tax.calendars.ethiopian')}</option>
              <option value="gregorian">{t('tax.calendars.gregorian')}</option>
            </Select>
          </Field>
          <Field label={t('report.month')}>
            <Select value={choice.month} onChange={(event) => choose({ ...choice, month: Number(event.target.value) })}>
              {months.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('report.year')}>
            <YearInput value={choice.year} onChange={(n) => choose({ ...choice, year: n })} />
          </Field>
        </>
      )}
      {choice.kind === 'fiscal_year' && (
        <Field label={t('report.fiscalYear')}>
          <YearInput value={choice.year} onChange={(n) => choose({ ...choice, year: n })} />
        </Field>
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
        <Field label={t('report.scope')}>
          <Select
            value={period.scope}
            onChange={(event) => {
              onChange?.();
              period.setScope(event.target.value as PnlScope);
            }}
          >
            <option value="branch">{t('report.scopes.branch', { code: branchCode })}</option>
            <option value="all">{t('report.scopes.all')}</option>
          </Select>
        </Field>
      )}
      {children}
    </FilterBar>
  );
}
