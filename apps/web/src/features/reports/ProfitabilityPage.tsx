import {
  Money,
  PROFIT_GROUPINGS,
  type Profitability,
  type ProfitabilityQuery,
  type ProfitabilityRow,
  type ProfitGrouping,
} from '@pms/shared';
import type { TFunction } from 'i18next';
import { Download, Info, Printer } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { download } from '../../components/imports/importFile.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  PageContainer,
  PageHeader,
  Select,
  SummaryStrip,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import { focusRing } from '../../components/ui/styles.js';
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
  const birr = useBirr();
  const period = useReportPeriod();
  const [groupBy, setGroupBy] = useState<ProfitGrouping>('product');
  const [sort, setSort] = useState<Sort>('grossProfit');
  const [opened, setOpened] = useState<ProfitabilityRow | null>(null);
  const query: ProfitabilityQuery | null = period.query ? { ...period.query, groupBy } : null;
  const report = useProfitability(query);
  const am = i18n.language === 'am';
  const data = query === null ? undefined : report.data;
  const rows = data ? sorted(data.rows, sort) : [];
  const shown = period.query && (
    <>
      <DateText value={period.query.from} /> – <DateText value={period.query.to} /> ·{' '}
      {period.query.scope === 'all' ? t('report.scopes.all') : t('report.scopes.branch', { code: branch.code })}
    </>
  );
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('profitability.title')}</span>}
          actions={
            data && (
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <Button icon={Download} onClick={() => exportReport(t, am, data, rows, 'xlsx')}>
                  {t('report.export')}
                </Button>
                <Button icon={Download} onClick={() => exportReport(t, am, data, rows, 'csv')}>
                  {t('report.exportCsv')}
                </Button>
                <Button icon={Printer} onClick={() => window.print()}>
                  {t('report.print')}
                </Button>
              </div>
            )
          }
        />
        <ReportPeriodFields period={period} branchCode={branch.code} onChange={() => setOpened(null)} summary={shown}>
          <Field label={t('profitability.groupBy')}>
            <Select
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
            </Select>
          </Field>
          <Field label={t('profitability.sortBy')}>
            <Select value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t(`profitability.sorts.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        </ReportPeriodFields>
        {query === null ? (
          <p className="m-0 text-body text-text-muted">{t('report.chooseRange')}</p>
        ) : (
          <QueryState query={report}>
            {(loaded) => (
              <>
                <SummaryStrip
                  items={[
                    { label: t('profitability.netSales'), value: birr(loaded.totals.netSales) },
                    { label: t('profitability.costOfSales'), value: birr(loaded.totals.costOfSales) },
                    { label: t('profitability.grossProfit'), value: birr(loaded.totals.grossProfit) },
                    { label: t('profitability.margin'), value: margin(loaded.totals.marginPercent) },
                  ]}
                />
                <Rows report={loaded} rows={sorted(loaded.rows, sort)} opened={opened} onOpen={setOpened} />
                {opened && <Documents report={loaded} row={opened} onClose={() => setOpened(null)} />}
              </>
            )}
          </QueryState>
        )}
      </section>
    </PageContainer>
  );
}

const margin = (percent: string | null) => (percent === null ? '—' : `${percent} %`);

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
  const grouping = t(`profitability.groupings.${report.groupBy}`);
  const figures = (row: Pick<ProfitabilityRow, 'netSales' | 'costOfSales' | 'grossProfit' | 'marginPercent'>) => (
    <>
      <Td numeric>{birr(row.netSales)}</Td>
      <Td numeric>{birr(row.costOfSales)}</Td>
      <Td numeric>
        <strong className="font-semibold">{birr(row.grossProfit)}</strong>
      </Td>
      <Td numeric>{margin(row.marginPercent)}</Td>
    </>
  );
  return (
    <>
      <Table caption={t('profitability.caption', { grouping })}>
        <thead>
          <tr>
            <Th>{grouping}</Th>
            <Th numeric>{t('profitability.netSales')}</Th>
            <Th numeric>{t('profitability.costOfSales')}</Th>
            <Th numeric>{t('profitability.grossProfit')}</Th>
            <Th numeric>{t('profitability.margin')}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <Td colSpan={5}>
                <EmptyState message={t('profitability.empty')} hint={t('report.emptyHint')} />
              </Td>
            </tr>
          )}
          {rows.map((row) => {
            const isOpen = opened?.key === row.key;
            return (
              <tr key={row.key}>
                <Th scope="row">
                  <button
                    type="button"
                    className={`m-0 min-h-0 cursor-pointer rounded border-0 bg-transparent p-0 text-left text-data font-medium text-link underline ${focusRing}`}
                    aria-expanded={isOpen}
                    onClick={() => onOpen(isOpen ? null : row)}
                  >
                    {report.groupBy === 'day' ? <DateText value={row.key} /> : rowName(t, am, row)}
                  </button>
                  {row.detail && <span className="text-small font-normal text-text-muted"> {row.detail}</span>}
                  {belowCost(row) && (
                    <>
                      {' '}
                      <Badge tone="warning">{t('profitability.belowCost')}</Badge>
                    </>
                  )}
                </Th>
                {figures(row)}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <Th scope="row">{t('profitability.rounding')}</Th>
            <Td numeric>{birr(report.totals.rounding)}</Td>
            <Td colSpan={3} />
          </tr>
          <TotalRow>
            <Th scope="row">{t('profitability.total')}</Th>
            {figures(report.totals)}
          </TotalRow>
        </tfoot>
      </Table>
      <p className="mt-0 mb-6 flex items-start gap-2 text-small text-text-muted">
        <Info aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
        <span>{t('profitability.note')}</span>
      </p>
    </>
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
    <div className="print:hidden">
      <Card
        title={t('profitability.documentsOf', { row: name })}
        actions={<Button onClick={onClose}>{t('pnl.close')}</Button>}
      >
        <QueryState query={documents}>
          {(data) => (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse bg-surface text-data text-text">
                  <thead>
                    <tr>
                      <Th>{t('pnl.document')}</Th>
                      <Th>{t('pnl.documentType')}</Th>
                      <Th>{t('pnl.date')}</Th>
                      <Th>{t('pnl.branch')}</Th>
                      <Th numeric>{t('profitability.netSales')}</Th>
                      <Th numeric>{t('profitability.costOfSales')}</Th>
                      <Th numeric>{t('profitability.grossProfit')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.documents.map((doc) => (
                      <tr key={`${doc.type}-${doc.id}`}>
                        <Th scope="row">
                          {doc.type === 'sale' ? (
                            <Link
                              to={`/sales/${doc.id}/receipt`}
                              className={`rounded text-link underline ${focusRing}`}
                            >
                              {doc.number}
                            </Link>
                          ) : (
                            doc.number
                          )}
                        </Th>
                        <Td>{t(`pnl.documentTypes.${doc.type}`)}</Td>
                        <Td>
                          <DateText value={doc.businessDate} />
                        </Td>
                        <Td>{doc.branchCode}</Td>
                        <Td numeric>{birr(doc.netSales)}</Td>
                        <Td numeric>{birr(doc.costOfSales)}</Td>
                        <Td numeric>{birr(doc.grossProfit)}</Td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow>
                      <Th scope="row" colSpan={4}>
                        {t('pnl.documentsTotal', { number: data.total })}
                      </Th>
                      <Td numeric>{birr(data.netSales)}</Td>
                      <Td numeric>{birr(data.costOfSales)}</Td>
                      <Td numeric>{birr(data.grossProfit)}</Td>
                    </TotalRow>
                  </tfoot>
                </table>
              </div>
              {data.total > PAGE_SIZE && (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
                    {t('pnl.previousPage')}
                  </Button>
                  <span>{t('pnl.pageOf', { page, pages: Math.ceil(data.total / PAGE_SIZE) })}</span>
                  <Button disabled={page * PAGE_SIZE >= data.total} onClick={() => setPage(page + 1)}>
                    {t('pnl.nextPage')}
                  </Button>
                </div>
              )}
            </>
          )}
        </QueryState>
      </Card>
    </div>
  );
}
