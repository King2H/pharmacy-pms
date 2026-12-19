import {
  SALES_GROUPINGS,
  type SalesGrouping,
  type SalesReport,
  type SalesReportQuery,
  type SalesReportRow,
} from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { download } from '../../components/imports/importFile.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import { writeCsv } from '../../lib/csv.js';
import { writeXlsx } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { useBirr } from '../shifts/index.js';
import { useSalesReport, useSalesReportDocuments } from './queries.js';

const PAGE_SIZE = 50;

/** A row's name in the reader's language; a category or shift that is not there reads as such. */
function rowName(t: TFunction, am: boolean, groupBy: SalesGrouping, row: SalesReportRow): string {
  if (row.key === 'none') return t(`salesReport.none.${groupBy}`);
  return (am && row.labelAm) || row.label;
}

/** The figures of a row, in the table's order. */
const figuresOf = (row: Omit<SalesReportRow, 'key' | 'label' | 'labelAm' | 'detail'>) => [
  row.sales,
  row.discounts,
  row.returns,
  row.netSales,
  row.vat,
  String(row.saleCount),
  String(row.returnCount),
];

function sheetRows(t: TFunction, am: boolean, report: SalesReport): string[][] {
  const header = [
    t(`salesReport.groupings.${report.groupBy}`),
    t('salesReport.detail'),
    t('salesReport.sales'),
    t('salesReport.discounts'),
    t('salesReport.returns'),
    t('salesReport.netSales'),
    t('salesReport.vat'),
    t('salesReport.saleCount'),
    t('salesReport.returnCount'),
  ];
  return [
    [`${t('salesReport.title')}: ${report.from} – ${report.to}`],
    header,
    ...report.rows.map((row) => [rowName(t, am, report.groupBy, row), row.detail ?? '', ...figuresOf(row)]),
    [t('salesReport.rounding'), '', '', '', '', report.totals.rounding],
    [t('salesReport.total'), '', ...figuresOf(report.totals)],
  ];
}

function exportReport(t: TFunction, am: boolean, report: SalesReport, format: 'csv' | 'xlsx'): void {
  const name = `sales-${report.groupBy}-${report.from}-${report.to}-${report.scope}`;
  const rows = sheetRows(t, am, report);
  if (format === 'csv') {
    download(`${name}.csv`, writeCsv(rows), 'text/csv;charset=utf-8');
    return;
  }
  const workbook = writeXlsx([
    {
      name: t('salesReport.sheet'),
      rows,
      numberColumns: [2, 3, 4, 5, 6, 7, 8],
      widths: [36, 20, 14, 14, 14, 14, 14, 10, 10],
    },
  ]);
  download(`${name}.xlsx`, workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

/**
 * `/reports/sales` (#135, FR-RPT-1): what was sold in a day, a month, an Ethiopian fiscal year or any range, by day,
 * shift, seller, product or category, with the takings by payment method. Read from the sales, returns and voids;
 * each row opens the documents behind it. A seller without report access sees only their own sales.
 */
export function SalesReportPage() {
  const { t, i18n } = useTranslation();
  const { branch, permissions } = useSignedIn();
  const period = useReportPeriod();
  const [groupBy, setGroupBy] = useState<SalesGrouping>('day');
  const [opened, setOpened] = useState<SalesReportRow | null>(null);
  const readsAll = permissions.includes('reports.all') || permissions.includes('finance.manage');
  const query: SalesReportQuery | null = period.query ? { ...period.query, groupBy } : null;
  const report = useSalesReport(query);
  const am = i18n.language === 'am';
  return (
    <section aria-labelledby="page-title" className="sales-report">
      <h1 id="page-title">{t('salesReport.title')}</h1>
      <ReportPeriodFields period={period} branchCode={branch.code} scopes={readsAll} onChange={() => setOpened(null)}>
        <label>
          {t('salesReport.groupBy')}
          <select
            value={groupBy}
            onChange={(event) => {
              setOpened(null);
              setGroupBy(event.target.value as SalesGrouping);
            }}
          >
            {SALES_GROUPINGS.map((grouping) => (
              <option key={grouping} value={grouping}>
                {t(`salesReport.groupings.${grouping}`)}
              </option>
            ))}
          </select>
        </label>
      </ReportPeriodFields>
      {query === null ? (
        <p className="muted">{t('report.chooseRange')}</p>
      ) : (
        <QueryState query={report}>
          {(data) => (
            <>
              {data.ownSalesOnly && (
                <p role="note" className="notice">
                  {t('salesReport.ownSalesOnly')}
                </p>
              )}
              <p className="actions no-print">
                <button type="button" onClick={() => exportReport(t, am, data, 'xlsx')}>
                  {t('report.export')}
                </button>{' '}
                <button type="button" onClick={() => exportReport(t, am, data, 'csv')}>
                  {t('report.exportCsv')}
                </button>{' '}
                <button type="button" onClick={() => window.print()}>
                  {t('report.print')}
                </button>
              </p>
              <Rows report={data} opened={opened} onOpen={setOpened} />
              <Methods report={data} />
              {opened && <Documents report={data} row={opened} onClose={() => setOpened(null)} />}
            </>
          )}
        </QueryState>
      )}
    </section>
  );
}

function Rows({
  report,
  opened,
  onOpen,
}: {
  report: SalesReport;
  opened: SalesReportRow | null;
  onOpen: (row: SalesReportRow | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const am = i18n.language === 'am';
  const amounts = (row: Omit<SalesReportRow, 'key' | 'label' | 'labelAm' | 'detail'>) => (
    <>
      <td className="number">{birr(row.sales)}</td>
      <td className="number">{birr(row.discounts)}</td>
      <td className="number">{birr(row.returns)}</td>
      <td className="number">
        <strong>{birr(row.netSales)}</strong>
      </td>
      <td className="number">{birr(row.vat)}</td>
      <td className="number">{row.saleCount}</td>
      <td className="number">{row.returnCount}</td>
    </>
  );
  return (
    <div className="table-scroll">
      <table>
        <caption>{t('salesReport.caption', { grouping: t(`salesReport.groupings.${report.groupBy}`) })}</caption>
        <thead>
          <tr>
            <th scope="col">{t(`salesReport.groupings.${report.groupBy}`)}</th>
            <th scope="col" className="number">
              {t('salesReport.sales')}
            </th>
            <th scope="col" className="number">
              {t('salesReport.discounts')}
            </th>
            <th scope="col" className="number">
              {t('salesReport.returns')}
            </th>
            <th scope="col" className="number">
              {t('salesReport.netSales')}
            </th>
            <th scope="col" className="number">
              {t('salesReport.vat')}
            </th>
            <th scope="col" className="number">
              {t('salesReport.saleCount')}
            </th>
            <th scope="col" className="number">
              {t('salesReport.returnCount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {report.rows.length === 0 && (
            <tr>
              <td colSpan={8} className="muted">
                {t('salesReport.empty')}
              </td>
            </tr>
          )}
          {report.rows.map((row) => {
            const isOpen = opened?.key === row.key;
            return (
              <tr key={row.key}>
                <th scope="row">
                  <button
                    type="button"
                    className="link"
                    aria-expanded={isOpen}
                    onClick={() => onOpen(isOpen ? null : row)}
                  >
                    {report.groupBy === 'day' ? <DateText value={row.key} /> : rowName(t, am, report.groupBy, row)}
                  </button>
                  {row.detail && <span className="muted"> {row.detail}</span>}
                </th>
                {amounts(row)}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{t('salesReport.rounding')}</th>
            <td colSpan={3} />
            <td className="number">{birr(report.totals.rounding)}</td>
            <td colSpan={3} />
          </tr>
          <tr>
            <th scope="row">{t('salesReport.total')}</th>
            {amounts(report.totals)}
          </tr>
        </tfoot>
      </table>
      <p className="muted">
        {t('salesReport.voided', { count: report.voided.count, amount: birr(report.voided.amount) })}
      </p>
    </div>
  );
}

function Methods({ report }: { report: SalesReport }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const am = i18n.language === 'am';
  return (
    <section aria-labelledby="methods-title">
      <h2 id="methods-title">{t('salesReport.methods')}</h2>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('salesReport.method')}</th>
              <th scope="col" className="number">
                {t('salesReport.taken')}
              </th>
              <th scope="col" className="number">
                {t('salesReport.voidedBack')}
              </th>
              <th scope="col" className="number">
                {t('salesReport.refunded')}
              </th>
              <th scope="col" className="number">
                {t('salesReport.net')}
              </th>
            </tr>
          </thead>
          <tbody>
            {report.methods.map((m) => (
              <tr key={m.method.id}>
                <th scope="row">{am ? m.method.nameAm : m.method.nameEn}</th>
                <td className="number">{birr(m.taken)}</td>
                <td className="number">{birr(m.voided)}</td>
                <td className="number">{birr(m.refunded)}</td>
                <td className="number">
                  <strong>{birr(m.net)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">{t('salesReport.customerPayments', { amount: birr(report.customerPayments) })}</p>
    </section>
  );
}

function Documents({ report, row, onClose }: { report: SalesReport; row: SalesReportRow; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const [page, setPage] = useState(1);
  const documents = useSalesReportDocuments({
    from: report.from,
    to: report.to,
    scope: report.scope,
    groupBy: report.groupBy,
    key: row.key,
    page,
    pageSize: PAGE_SIZE,
  });
  const name = report.groupBy === 'day' ? row.key : rowName(t, i18n.language === 'am', report.groupBy, row);
  return (
    <section aria-labelledby="documents-title" className="no-print">
      <h2 id="documents-title">{t('salesReport.documentsOf', { row: name })}</h2>
      <QueryState query={documents}>
        {(data) => (
          <>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('pnl.document')}</th>
                    <th scope="col">{t('pnl.documentType')}</th>
                    <th scope="col">{t('pnl.date')}</th>
                    <th scope="col">{t('salesReport.seller')}</th>
                    <th scope="col">{t('pnl.branch')}</th>
                    <th scope="col" className="number">
                      {t('pnl.amount')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.documents.map((doc) => (
                    <tr key={`${doc.type}-${doc.id}`}>
                      <th scope="row">
                        {doc.type === 'sale' ? <Link to={`/sales/${doc.id}/receipt`}>{doc.number}</Link> : doc.number}
                      </th>
                      <td>{t(`pnl.documentTypes.${doc.type}`)}</td>
                      <td>
                        <DateText value={doc.businessDate} />
                      </td>
                      <td>{doc.seller}</td>
                      <td>{doc.branchCode}</td>
                      <td className="number">{birr(doc.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={5}>
                      {t('pnl.documentsTotal', { number: data.total })}
                    </th>
                    <td className="number">
                      <strong>{birr(data.sum)}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {data.total > PAGE_SIZE && (
              <p>
                <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  {t('pnl.previousPage')}
                </button>{' '}
                {t('pnl.pageOf', { page, pages: Math.ceil(data.total / PAGE_SIZE) })}{' '}
                <button type="button" disabled={page * PAGE_SIZE >= data.total} onClick={() => setPage(page + 1)}>
                  {t('pnl.nextPage')}
                </button>
              </p>
            )}
          </>
        )}
      </QueryState>
      <button type="button" onClick={onClose}>
        {t('pnl.close')}
      </button>
    </section>
  );
}
