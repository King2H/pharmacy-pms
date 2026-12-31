import {
  SALES_GROUPINGS,
  type SalesGrouping,
  type SalesReport,
  type SalesReportQuery,
  type SalesReportRow,
} from '@pms/shared';
import type { TFunction } from 'i18next';
import { Download, Printer } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { download } from '../../components/imports/importFile.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportNote } from '../../components/ReportNote.js';
import { ReportPager } from '../../components/ReportPager.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import {
  Button,
  Card,
  EmptyState,
  Field,
  Notice,
  PageContainer,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import { innerTable, linkButton, textLink } from '../../components/ui/styles.js';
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
  const data = query === null ? undefined : report.data;
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('salesReport.title')}</span>}
          actions={
            data && (
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <Button icon={Download} onClick={() => exportReport(t, am, data, 'xlsx')}>
                  {t('report.export')}
                </Button>
                <Button icon={Download} onClick={() => exportReport(t, am, data, 'csv')}>
                  {t('report.exportCsv')}
                </Button>
                <Button icon={Printer} onClick={() => window.print()}>
                  {t('report.print')}
                </Button>
              </div>
            )
          }
        />
        <ReportPeriodFields period={period} branchCode={branch.code} scopes={readsAll} onChange={() => setOpened(null)}>
          <Field label={t('salesReport.groupBy')}>
            <Select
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
            </Select>
          </Field>
        </ReportPeriodFields>
        {query === null ? (
          <p className="m-0 text-body text-text-muted">{t('report.chooseRange')}</p>
        ) : (
          <QueryState query={report}>
            {(loaded) => (
              <>
                {loaded.ownSalesOnly && <Notice standing>{t('salesReport.ownSalesOnly')}</Notice>}
                <Rows report={loaded} opened={opened} onOpen={setOpened} />
                <Methods report={loaded} />
                {opened && <Documents report={loaded} row={opened} onClose={() => setOpened(null)} />}
              </>
            )}
          </QueryState>
        )}
      </section>
    </PageContainer>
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
  const grouping = t(`salesReport.groupings.${report.groupBy}`);
  const amounts = (row: Omit<SalesReportRow, 'key' | 'label' | 'labelAm' | 'detail'>) => (
    <>
      <Td numeric>{birr(row.sales)}</Td>
      <Td numeric>{birr(row.discounts)}</Td>
      <Td numeric>{birr(row.returns)}</Td>
      <Td numeric>
        <strong className="font-semibold">{birr(row.netSales)}</strong>
      </Td>
      <Td numeric>{birr(row.vat)}</Td>
      <Td numeric>{row.saleCount}</Td>
      <Td numeric>{row.returnCount}</Td>
    </>
  );
  return (
    <>
      <Table caption={t('salesReport.caption', { grouping })}>
        <thead>
          <tr>
            <Th>{grouping}</Th>
            <Th numeric>{t('salesReport.sales')}</Th>
            <Th numeric>{t('salesReport.discounts')}</Th>
            <Th numeric>{t('salesReport.returns')}</Th>
            <Th numeric>{t('salesReport.netSales')}</Th>
            <Th numeric>{t('salesReport.vat')}</Th>
            <Th numeric>{t('salesReport.saleCount')}</Th>
            <Th numeric>{t('salesReport.returnCount')}</Th>
          </tr>
        </thead>
        <tbody>
          {report.rows.length === 0 && (
            <tr>
              <Td colSpan={8}>
                <EmptyState message={t('salesReport.empty')} />
              </Td>
            </tr>
          )}
          {report.rows.map((row) => {
            const isOpen = opened?.key === row.key;
            return (
              <tr key={row.key}>
                <Th scope="row">
                  <button
                    type="button"
                    className={linkButton}
                    aria-expanded={isOpen}
                    onClick={() => onOpen(isOpen ? null : row)}
                  >
                    {report.groupBy === 'day' ? <DateText value={row.key} /> : rowName(t, am, report.groupBy, row)}
                  </button>
                  {row.detail && <span className="text-small font-normal text-text-muted"> {row.detail}</span>}
                </Th>
                {amounts(row)}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <Th scope="row">{t('salesReport.rounding')}</Th>
            <Td colSpan={3} />
            <Td numeric>{birr(report.totals.rounding)}</Td>
            <Td colSpan={3} />
          </tr>
          <TotalRow>
            <Th scope="row">{t('salesReport.total')}</Th>
            {amounts(report.totals)}
          </TotalRow>
        </tfoot>
      </Table>
      <ReportNote>
        {t('salesReport.voided', { count: report.voided.count, amount: birr(report.voided.amount) })}
      </ReportNote>
    </>
  );
}

function Methods({ report }: { report: SalesReport }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const am = i18n.language === 'am';
  return (
    <>
      <Table caption={t('salesReport.methods')}>
        <thead>
          <tr>
            <Th>{t('salesReport.method')}</Th>
            <Th numeric>{t('salesReport.taken')}</Th>
            <Th numeric>{t('salesReport.voidedBack')}</Th>
            <Th numeric>{t('salesReport.refunded')}</Th>
            <Th numeric>{t('salesReport.net')}</Th>
          </tr>
        </thead>
        <tbody>
          {report.methods.map((m) => (
            <tr key={m.method.id}>
              <Th scope="row">{am ? m.method.nameAm : m.method.nameEn}</Th>
              <Td numeric>{birr(m.taken)}</Td>
              <Td numeric>{birr(m.voided)}</Td>
              <Td numeric>{birr(m.refunded)}</Td>
              <Td numeric>
                <strong className="font-semibold">{birr(m.net)}</strong>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <ReportNote>{t('salesReport.customerPayments', { amount: birr(report.customerPayments) })}</ReportNote>
    </>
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
    <div className="print:hidden">
      <Card
        title={t('salesReport.documentsOf', { row: name })}
        actions={<Button onClick={onClose}>{t('pnl.close')}</Button>}
      >
        <QueryState query={documents}>
          {(data) => (
            <>
              <div className="overflow-x-auto">
                <table className={innerTable}>
                  <thead>
                    <tr>
                      <Th>{t('pnl.document')}</Th>
                      <Th>{t('pnl.documentType')}</Th>
                      <Th>{t('pnl.date')}</Th>
                      <Th>{t('salesReport.seller')}</Th>
                      <Th>{t('pnl.branch')}</Th>
                      <Th numeric>{t('pnl.amount')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.documents.map((doc) => (
                      <tr key={`${doc.type}-${doc.id}`}>
                        <Th scope="row">
                          {doc.type === 'sale' ? (
                            <Link to={`/sales/${doc.id}/receipt`} className={textLink}>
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
                        <Td>{doc.seller}</Td>
                        <Td>{doc.branchCode}</Td>
                        <Td numeric>{birr(doc.amount)}</Td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow>
                      <Th scope="row" colSpan={5}>
                        {t('pnl.documentsTotal', { number: data.total })}
                      </Th>
                      <Td numeric>{birr(data.sum)}</Td>
                    </TotalRow>
                  </tfoot>
                </table>
              </div>
              <ReportPager page={page} total={data.total} pageSize={PAGE_SIZE} onPage={setPage} />
            </>
          )}
        </QueryState>
      </Card>
    </div>
  );
}
