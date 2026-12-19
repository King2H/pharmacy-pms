import {
  daysBetween,
  ethiopianMonthLength,
  toEthiopian,
  type PnlPeriodChoice,
  type TaxSummary,
  type TaxSummaryQuery,
} from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import { monthNames } from '../../lib/dates.js';
import type { SheetData } from '../../lib/xlsx.js';
import { useBirr } from '../shifts/index.js';
import { useTaxSummary } from './queries.js';

/** The summary's query for a period of the shared choice (#140): a month or fiscal year as such, else a range. */
export function taxQuery(choice: PnlPeriodChoice): TaxSummaryQuery {
  switch (choice.kind) {
    case 'month':
      return { period: 'month', calendar: choice.calendar, year: choice.year, month: choice.month };
    case 'fiscal_year':
      return { period: 'fiscal_year', calendar: 'ethiopian', year: choice.year };
    case 'day':
      return { period: 'range', calendar: 'ethiopian', from: choice.day, to: choice.day };
    case 'range':
      return { period: 'range', calendar: 'ethiopian', from: choice.from, to: choice.to };
  }
}

type Row = { from: string; to: string };

/** A row covers a day, a whole Ethiopian month, or part of one at either end of a range. */
function rowKind(row: Row): 'day' | 'month' | 'part' {
  if (row.from === row.to) return 'day';
  const { year, month, day } = toEthiopian(row.from);
  return day === 1 && daysBetween(row.from, row.to) + 1 === ethiopianMonthLength(year, month) ? 'month' : 'part';
}

function monthLabel(from: string, language: 'en' | 'am'): string {
  const { year, month } = toEthiopian(from);
  return `${monthNames('ethiopian', language)[month - 1]} ${year}`;
}

/** The summary as one sheet (#140): its rows and total, VAT on sales by rate, and the input VAT. */
export function taxSheet(t: TFunction, data: TaxSummary, language: 'en' | 'am'): SheetData {
  const regimes = new Set(data.regimes.map((span) => span.regime));
  const vat = regimes.has('vat');
  const turnover = regimes.has('turnover_tax');
  const figures = (row: TaxSummary['totals']) => [
    row.sales,
    row.returns,
    row.netSales,
    ...(vat ? [row.outputVat, row.inputVat, row.vatDifference] : []),
    ...(turnover ? [row.turnoverTax] : []),
  ];
  const label = (row: Row) =>
    rowKind(row) === 'day'
      ? row.from
      : rowKind(row) === 'month'
        ? monthLabel(row.from, language)
        : `${row.from} – ${row.to}`;
  const width = 4 + (vat ? 3 : 0) + (turnover ? 1 : 0);
  const pad = (cells: string[]) => [...cells, ...Array.from({ length: Math.max(0, width - cells.length) }, () => '')];
  const rows: string[][] = [
    [
      t('tax.periodColumn'),
      t('tax.sales'),
      t('tax.returns'),
      t('tax.netSales'),
      ...(vat ? [t('tax.outputVat'), t('tax.inputVat'), t('tax.vatDifference')] : []),
      ...(turnover ? [t('tax.turnoverTax')] : []),
    ],
    ...data.rows.map((row) => [label(row), ...figures(row)]),
    [t('tax.total'), ...figures(data.totals)],
  ];
  if (vat) {
    rows.push(pad([]), pad([t('tax.outputByRate')]));
    rows.push(
      pad([t('products.taxCategory'), t('tax.ratePercent'), t('tax.sales'), t('tax.vatOnSales'), t('tax.returns')]),
    );
    for (const line of data.outputVatByRate) {
      rows.push(
        pad([t(`products.taxCategories.${line.category}`), line.ratePercent, line.sales, line.vat, line.returns]),
      );
    }
    rows.push(pad([]), pad([t('tax.inputVat')]));
    rows.push(pad([t('tax.input.supplierInvoices'), data.inputVat.supplierInvoices]));
    rows.push(pad([t('tax.input.creditNotes'), `-${data.inputVat.creditNotes}`]));
    rows.push(pad([t('tax.input.expenses'), data.inputVat.expenses]));
    rows.push(pad([t('tax.inputVat'), data.inputVat.total]));
  }
  return {
    name: t('tax.sheet'),
    rows,
    numberColumns: Array.from({ length: width - 1 }, (_, i) => i + 1),
    widths: [24, ...Array.from({ length: width - 1 }, () => 14)],
  };
}

/**
 * `/tax-summary` (#129, FR-FIN-5): VAT, turnover tax and sales totals of a period of the shared choice (#140), every
 * branch: a month by day, an Ethiopian fiscal year by Ethiopian month (from Hamle 1), a range by day up to two
 * months, else by Ethiopian month. The sections shown follow the regimes in force in the period. For the tax
 * adviser's review, not a filed return; exported and printed.
 */
export function TaxSummaryPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const period = useReportPeriod();
  const query = period.query ? taxQuery(period.choice) : null;
  const summary = useTaxSummary(query);
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('tax.summaryTitle')}</h1>
      <p role="note" className="notice">
        {t('tax.notAReturn')}
      </p>
      <ReportPeriodFields period={period} branchCode="" scopes={false} />
      {query && (
        <QueryState query={summary}>
          {(data) => (
            <>
              <ReportActions file={`tax-summary-${data.from}-${data.to}`} sheet={() => taxSheet(t, data, language)} />
              <Summary data={data} />
            </>
          )}
        </QueryState>
      )}
    </section>
  );
}

function Summary({ data }: { data: TaxSummary }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const regimes = new Set(data.regimes.map((span) => span.regime));
  const vat = regimes.has('vat');
  const turnover = regimes.has('turnover_tax');
  const byMonth = data.rows.some((row) => rowKind(row) !== 'day');
  const rowLabel = (row: Row) => {
    const kind = rowKind(row);
    if (kind === 'day') return <DateText value={row.from} />;
    if (kind === 'month') return monthLabel(row.from, language);
    return (
      <>
        <DateText value={row.from} /> – <DateText value={row.to} />
      </>
    );
  };
  return (
    <>
      <p>
        <DateText value={data.from} /> – <DateText value={data.to} />
      </p>
      <ul aria-label={t('tax.regimesInPeriod')}>
        {data.regimes.map((span) => (
          <li key={span.from}>
            {t(`tax.regimes.${span.regime}`)}: <DateText value={span.from} /> – <DateText value={span.to} />
          </li>
        ))}
      </ul>
      <div className="table-scroll">
        <table>
          <caption>{byMonth ? t('tax.byMonth') : t('tax.byDay')}</caption>
          <thead>
            <tr>
              <th scope="col">{byMonth ? t('tax.periodColumn') : t('tax.day')}</th>
              <th scope="col" className="number">
                {t('tax.sales')}
              </th>
              <th scope="col" className="number">
                {t('tax.returns')}
              </th>
              <th scope="col" className="number">
                {t('tax.netSales')}
              </th>
              {vat && (
                <>
                  <th scope="col" className="number">
                    {t('tax.outputVat')}
                  </th>
                  <th scope="col" className="number">
                    {t('tax.inputVat')}
                  </th>
                  <th scope="col" className="number">
                    {t('tax.vatDifference')}
                  </th>
                </>
              )}
              {turnover && (
                <th scope="col" className="number">
                  {t('tax.turnoverTax')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.from}>
                <th scope="row">{rowLabel(row)}</th>
                <td className="number">{birr(row.sales)}</td>
                <td className="number">{birr(row.returns)}</td>
                <td className="number">{birr(row.netSales)}</td>
                {vat && (
                  <>
                    <td className="number">{birr(row.outputVat)}</td>
                    <td className="number">{birr(row.inputVat)}</td>
                    <td className="number">{birr(row.vatDifference)}</td>
                  </>
                )}
                {turnover && <td className="number">{birr(row.turnoverTax)}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t('tax.total')}</th>
              <td className="number">{birr(data.totals.sales)}</td>
              <td className="number">{birr(data.totals.returns)}</td>
              <td className="number">
                <strong>{birr(data.totals.netSales)}</strong>
              </td>
              {vat && (
                <>
                  <td className="number">{birr(data.totals.outputVat)}</td>
                  <td className="number">{birr(data.totals.inputVat)}</td>
                  <td className="number">
                    <strong>{birr(data.totals.vatDifference)}</strong>
                  </td>
                </>
              )}
              {turnover && (
                <td className="number">
                  <strong>{birr(data.totals.turnoverTax)}</strong>
                </td>
              )}
            </tr>
          </tfoot>
        </table>
      </div>
      {vat && (
        <section aria-labelledby="vat-title">
          <h2 id="vat-title">{t('tax.vatSection')}</h2>
          <table>
            <caption>{t('tax.outputByRate')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('products.taxCategory')}</th>
                <th scope="col" className="number">
                  {t('tax.ratePercent')}
                </th>
                <th scope="col" className="number">
                  {t('tax.sales')}
                </th>
                <th scope="col" className="number">
                  {t('tax.vatOnSales')}
                </th>
                <th scope="col" className="number">
                  {t('tax.returns')}
                </th>
                <th scope="col" className="number">
                  {t('tax.vatOnReturns')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.outputVatByRate.map((line) => (
                <tr key={`${line.category}-${line.ratePercent}`}>
                  <th scope="row">{t(`products.taxCategories.${line.category}`)}</th>
                  <td className="number">{line.ratePercent} %</td>
                  <td className="number">{birr(line.sales)}</td>
                  <td className="number">{birr(line.vat)}</td>
                  <td className="number">{birr(line.returns)}</td>
                  <td className="number">{birr(line.returnsVat)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="details" aria-label={t('tax.inputVat')}>
            <div>
              <dt>{t('tax.input.supplierInvoices')}</dt>
              <dd>{birr(data.inputVat.supplierInvoices)}</dd>
            </div>
            <div>
              <dt>{t('tax.input.creditNotes')}</dt>
              <dd>−{birr(data.inputVat.creditNotes)}</dd>
            </div>
            <div>
              <dt>{t('tax.input.expenses')}</dt>
              <dd>{birr(data.inputVat.expenses)}</dd>
            </div>
            <div>
              <dt>{t('tax.inputVat')}</dt>
              <dd>
                <strong>{birr(data.inputVat.total)}</strong>
              </dd>
            </div>
          </dl>
        </section>
      )}
      {regimes.has('presumptive') && <p className="muted">{t('tax.presumptiveNote')}</p>}
    </>
  );
}
