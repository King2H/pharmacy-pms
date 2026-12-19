import {
  Money,
  PROFIT_GROUPINGS,
  type Profitability,
  type ProfitabilityQuery,
  type ProfitabilityRow,
  type ProfitGrouping,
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
import { useProfitability, useProfitabilityDocuments } from './queries.js';

const PAGE_SIZE = 50;
const SORTS = ['grossProfit', 'margin', 'netSales'] as const;
type Sort = (typeof SORTS)[number];

function rowName(t: TFunction, am: boolean, row: ProfitabilityRow): string {
  if (row.key === 'none') return t('profitability.noCategory');
  return (am && row.labelAm) || row.label;
}

/** Lowest gross profit first (as served), lowest margin first (none last), or highest sales first. */
function sorted(rows: readonly ProfitabilityRow[], sort: Sort): ProfitabilityRow[] {
  if (sort === 'grossProfit') return [...rows];
  if (sort === 'netSales') return [...rows].sort((a, b) => Money.of(b.netSales).compare(Money.of(a.netSales)));
  return [...rows].sort((a, b) => {
    if (a.marginPercent === null) return b.marginPercent === null ? 0 : 1;
    if (b.marginPercent === null) return -1;
    return Money.of(a.marginPercent).compare(Money.of(b.marginPercent));
  });
}

const belowCost = (row: { grossProfit: string }) => Money.of(row.grossProfit).isNegative();

function sheetRows(t: TFunction, am: boolean, report: Profitability, rows: ProfitabilityRow[]): string[][] {
  return [
    [`${t('profitability.title')}: ${report.from} – ${report.to}`],
    [
      t(`profitability.groupings.${report.groupBy}`),
      t('profitability.code'),
      t('profitability.netSales'),
      t('profitability.costOfSales'),
      t('profitability.grossProfit'),
      t('profitability.margin'),
    ],
    ...rows.map((row) => [
      report.groupBy === 'day' ? row.key : rowName(t, am, row),
      row.detail ?? '',
      row.netSales,
      row.costOfSales,
      row.grossProfit,
      row.marginPercent ?? '',
    ]),
    [t('profitability.rounding'), '', report.totals.rounding],
    [
      t('profitability.total'),
      '',
      report.totals.netSales,
      report.totals.costOfSales,
      report.totals.grossProfit,
      report.totals.marginPercent ?? '',
    ],
  ];
}

function exportReport(
  t: TFunction,
  am: boolean,
  report: Profitability,
  rows: ProfitabilityRow[],
  format: 'csv' | 'xlsx',
) {
  const name = `profitability-${report.groupBy}-${report.from}-${report.to}-${report.scope}`;
  const data = sheetRows(t, am, report, rows);
  if (format === 'csv') {
    download(`${name}.csv`, writeCsv(data), 'text/csv;charset=utf-8');
    return;
  }
  const workbook = writeXlsx([
    { name: t('profitability.sheet'), rows: data, numberColumns: [2, 3, 4, 5], widths: [36, 16, 14, 14, 14, 10] },
  ]);
  download(`${name}.xlsx`, workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

/**
 * `/reports/profitability` (#136, FR-RPT-6): gross margin by product, category or day for a period, at each lot's own
 * cost (G12), the lowest first so that what sells below cost is seen at once. The totals equal the P&L's gross profit.
 */
export function ProfitabilityPage() {
  const { t, i18n } = useTranslation();
  const { branch } = useSignedIn();
  const period = useReportPeriod();
  const [groupBy, setGroupBy] = useState<ProfitGrouping>('product');
  const [sort, setSort] = useState<Sort>('grossProfit');
  const [opened, setOpened] = useState<ProfitabilityRow | null>(null);
  const query: ProfitabilityQuery | null = period.query ? { ...period.query, groupBy } : null;
  const report = useProfitability(query);
  const am = i18n.language === 'am';
  return (
    <section aria-labelledby="page-title" className="profitability">
      <h1 id="page-title">{t('profitability.title')}</h1>
      <ReportPeriodFields period={period} branchCode={branch.code} onChange={() => setOpened(null)}>
        <label>
          {t('profitability.groupBy')}
          <select
            value={groupBy}
            onChange={(event) => {
              setOpened(null);
              setGroupBy(event.target.value as ProfitGrouping);
            }}
          >
            {PROFIT_GROUPINGS.map((grouping) => (
              <option key={grouping} value={grouping}>
                {t(`profitability.groupings.${grouping}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('profitability.sortBy')}
          <select value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`profitability.sorts.${s}`)}
              </option>
            ))}
          </select>
        </label>
      </ReportPeriodFields>
      {query === null ? (
        <p className="muted">{t('report.chooseRange')}</p>
      ) : (
        <QueryState query={report}>
          {(data) => {
            const rows = sorted(data.rows, sort);
            return (
              <>
                <p className="actions no-print">
                  <button type="button" onClick={() => exportReport(t, am, data, rows, 'xlsx')}>
                    {t('report.export')}
                  </button>{' '}
                  <button type="button" onClick={() => exportReport(t, am, data, rows, 'csv')}>
                    {t('report.exportCsv')}
                  </button>{' '}
                  <button type="button" onClick={() => window.print()}>
                    {t('report.print')}
                  </button>
                </p>
                <Rows report={data} rows={rows} opened={opened} onOpen={setOpened} />
                {opened && <Documents report={data} row={opened} onClose={() => setOpened(null)} />}
              </>
            );
          }}
        </QueryState>
      )}
    </section>
  );
}

function Rows({
  report,
  rows,
  opened,
  onOpen,
}: {
  report: Profitability;
  rows: ProfitabilityRow[];
  opened: ProfitabilityRow | null;
  onOpen: (row: ProfitabilityRow | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const am = i18n.language === 'am';
  const figures = (row: Pick<ProfitabilityRow, 'netSales' | 'costOfSales' | 'grossProfit' | 'marginPercent'>) => (
    <>
      <td className="number">{birr(row.netSales)}</td>
      <td className="number">{birr(row.costOfSales)}</td>
      <td className="number">
        <strong>{birr(row.grossProfit)}</strong>
      </td>
      <td className="number">{row.marginPercent === null ? '—' : `${row.marginPercent} %`}</td>
    </>
  );
  return (
    <div className="table-scroll">
      <table>
        <caption>{t('profitability.caption', { grouping: t(`profitability.groupings.${report.groupBy}`) })}</caption>
        <thead>
          <tr>
            <th scope="col">{t(`profitability.groupings.${report.groupBy}`)}</th>
            <th scope="col" className="number">
              {t('profitability.netSales')}
            </th>
            <th scope="col" className="number">
              {t('profitability.costOfSales')}
            </th>
            <th scope="col" className="number">
              {t('profitability.grossProfit')}
            </th>
            <th scope="col" className="number">
              {t('profitability.margin')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={5} className="muted">
                {t('profitability.empty')}
              </td>
            </tr>
          )}
          {rows.map((row) => {
            const isOpen = opened?.key === row.key;
            return (
              <tr key={row.key} className={belowCost(row) ? 'warning' : undefined}>
                <th scope="row">
                  <button
                    type="button"
                    className="link"
                    aria-expanded={isOpen}
                    onClick={() => onOpen(isOpen ? null : row)}
                  >
                    {report.groupBy === 'day' ? <DateText value={row.key} /> : rowName(t, am, row)}
                  </button>
                  {row.detail && <span className="muted"> {row.detail}</span>}
                  {belowCost(row) && <span className="badge"> {t('profitability.belowCost')}</span>}
                </th>
                {figures(row)}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{t('profitability.rounding')}</th>
            <td className="number">{birr(report.totals.rounding)}</td>
            <td colSpan={3} />
          </tr>
          <tr>
            <th scope="row">{t('profitability.total')}</th>
            {figures(report.totals)}
          </tr>
        </tfoot>
      </table>
      <p className="muted">{t('profitability.note')}</p>
    </div>
  );
}

function Documents({ report, row, onClose }: { report: Profitability; row: ProfitabilityRow; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const [page, setPage] = useState(1);
  const documents = useProfitabilityDocuments({
    from: report.from,
    to: report.to,
    scope: report.scope,
    groupBy: report.groupBy,
    key: row.key,
    page,
    pageSize: PAGE_SIZE,
  });
  const name = report.groupBy === 'day' ? row.key : rowName(t, i18n.language === 'am', row);
  return (
    <section aria-labelledby="documents-title" className="no-print">
      <h2 id="documents-title">{t('profitability.documentsOf', { row: name })}</h2>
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
                    <th scope="col">{t('pnl.branch')}</th>
                    <th scope="col" className="number">
                      {t('profitability.netSales')}
                    </th>
                    <th scope="col" className="number">
                      {t('profitability.costOfSales')}
                    </th>
                    <th scope="col" className="number">
                      {t('profitability.grossProfit')}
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
                      <td>{doc.branchCode}</td>
                      <td className="number">{birr(doc.netSales)}</td>
                      <td className="number">{birr(doc.costOfSales)}</td>
                      <td className="number">{birr(doc.grossProfit)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={4}>
                      {t('pnl.documentsTotal', { number: data.total })}
                    </th>
                    <td className="number">{birr(data.netSales)}</td>
                    <td className="number">{birr(data.costOfSales)}</td>
                    <td className="number">
                      <strong>{birr(data.grossProfit)}</strong>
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
