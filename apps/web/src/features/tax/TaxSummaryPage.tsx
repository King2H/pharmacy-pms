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
import { ReportNote } from '../../components/ReportNote.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import { Card, Notice, PageContainer, PageHeader, Table, Td, Th, TotalRow } from '../../components/ui/index.js';
import { innerTable } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('tax.summaryTitle')}</span>} />
        <Notice standing>{t('tax.notAReturn')}</Notice>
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
    </PageContainer>
  );
}

/** One line of a definition list: the input VAT's parts. */
const detailRow = 'grid grid-cols-[minmax(0,14rem)_1fr] gap-4 border-0 border-b border-solid border-border py-2';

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
      <p className="mt-0 mb-2 text-body text-text">
        <DateText value={data.from} /> – <DateText value={data.to} />
      </p>
      <ul aria-label={t('tax.regimesInPeriod')} className="mt-0 mb-4 ps-5 text-body text-text">
        {data.regimes.map((span) => (
          <li key={span.from}>
            {t(`tax.regimes.${span.regime}`)}: <DateText value={span.from} /> – <DateText value={span.to} />
          </li>
        ))}
      </ul>
      <Table caption={byMonth ? t('tax.byMonth') : t('tax.byDay')}>
        <thead>
          <tr>
            <Th>{byMonth ? t('tax.periodColumn') : t('tax.day')}</Th>
            <Th numeric>{t('tax.sales')}</Th>
            <Th numeric>{t('tax.returns')}</Th>
            <Th numeric>{t('tax.netSales')}</Th>
            {vat && (
              <>
                <Th numeric>{t('tax.outputVat')}</Th>
                <Th numeric>{t('tax.inputVat')}</Th>
                <Th numeric>{t('tax.vatDifference')}</Th>
              </>
            )}
            {turnover && <Th numeric>{t('tax.turnoverTax')}</Th>}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.from}>
              <Th scope="row">{rowLabel(row)}</Th>
              <Td numeric>{birr(row.sales)}</Td>
              <Td numeric>{birr(row.returns)}</Td>
              <Td numeric>{birr(row.netSales)}</Td>
              {vat && (
                <>
                  <Td numeric>{birr(row.outputVat)}</Td>
                  <Td numeric>{birr(row.inputVat)}</Td>
                  <Td numeric>{birr(row.vatDifference)}</Td>
                </>
              )}
              {turnover && <Td numeric>{birr(row.turnoverTax)}</Td>}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <TotalRow>
            <Th scope="row">{t('tax.total')}</Th>
            <Td numeric>{birr(data.totals.sales)}</Td>
            <Td numeric>{birr(data.totals.returns)}</Td>
            <Td numeric>{birr(data.totals.netSales)}</Td>
            {vat && (
              <>
                <Td numeric>{birr(data.totals.outputVat)}</Td>
                <Td numeric>{birr(data.totals.inputVat)}</Td>
                <Td numeric>{birr(data.totals.vatDifference)}</Td>
              </>
            )}
            {turnover && <Td numeric>{birr(data.totals.turnoverTax)}</Td>}
          </TotalRow>
        </tfoot>
      </Table>
      {vat && (
        <Card title={t('tax.vatSection')} className="mb-6">
          <div className="overflow-x-auto">
            <table className={innerTable}>
              <caption className="mb-2 text-left text-body font-semibold text-text">{t('tax.outputByRate')}</caption>
              <thead>
                <tr>
                  <Th>{t('products.taxCategory')}</Th>
                  <Th numeric>{t('tax.ratePercent')}</Th>
                  <Th numeric>{t('tax.sales')}</Th>
                  <Th numeric>{t('tax.vatOnSales')}</Th>
                  <Th numeric>{t('tax.returns')}</Th>
                  <Th numeric>{t('tax.vatOnReturns')}</Th>
                </tr>
              </thead>
              <tbody>
                {data.outputVatByRate.map((line) => (
                  <tr key={`${line.category}-${line.ratePercent}`}>
                    <Th scope="row">{t(`products.taxCategories.${line.category}`)}</Th>
                    <Td numeric>{line.ratePercent} %</Td>
                    <Td numeric>{birr(line.sales)}</Td>
                    <Td numeric>{birr(line.vat)}</Td>
                    <Td numeric>{birr(line.returns)}</Td>
                    <Td numeric>{birr(line.returnsVat)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl aria-label={t('tax.inputVat')} className="mt-6 mb-0 text-body text-text">
            <div className={detailRow}>
              <dt className="font-semibold">{t('tax.input.supplierInvoices')}</dt>
              <dd className="m-0 tabular-nums">{birr(data.inputVat.supplierInvoices)}</dd>
            </div>
            <div className={detailRow}>
              <dt className="font-semibold">{t('tax.input.creditNotes')}</dt>
              <dd className="m-0 tabular-nums">−{birr(data.inputVat.creditNotes)}</dd>
            </div>
            <div className={detailRow}>
              <dt className="font-semibold">{t('tax.input.expenses')}</dt>
              <dd className="m-0 tabular-nums">{birr(data.inputVat.expenses)}</dd>
            </div>
            <div className={detailRow}>
              <dt className="font-semibold">{t('tax.inputVat')}</dt>
              <dd className="m-0 font-semibold tabular-nums">{birr(data.inputVat.total)}</dd>
            </div>
          </dl>
        </Card>
      )}
      {regimes.has('presumptive') && <ReportNote>{t('tax.presumptiveNote')}</ReportNote>}
    </>
  );
}
