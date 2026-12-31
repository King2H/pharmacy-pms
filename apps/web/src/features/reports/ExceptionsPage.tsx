import {
  EXCEPTION_KINDS,
  type ExceptionDocument,
  type ExceptionFigure,
  type ExceptionKind,
  type ExceptionsReport,
  type ExceptionsUser,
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
  Badge,
  Button,
  Card,
  EmptyState,
  PageContainer,
  PageHeader,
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
import { useExceptionDocuments, useExceptionsReport } from './queries.js';

const PAGE_SIZE = 50;

/** Kinds counted only: there is no amount to add up. */
const COUNT_ONLY: ReadonlySet<ExceptionKind> = new Set(['fefoOverride', 'referenceOverride', 'allergyOverride']);

/** Where each document opens; a return has no page of its own. A void opens the sale it voided. */
const PAGES: Record<string, (id: string) => string> = {
  shift: (id) => `/shifts/${id}`,
  sale: (id) => `/sales/${id}/receipt`,
  sale_void: (id) => `/sales/${id}/receipt`,
  stock_adjustment: (id) => `/stock-adjustments/${id}`,
  dispensing_order: (id) => `/dispensing-orders/${id}`,
  stock_transfer: (id) => `/stock-transfers/${id}`,
  disposal: (id) => `/disposals/${id}`,
  supplier_return: (id) => `/supplier-returns/${id}`,
  supplier_payment: (id) => `/payables/payments/${id}`,
  customer_payment: (id) => `/customer-payments/${id}`,
  expense: (id) => `/expenses/${id}`,
};

const share = (value: string | null) => (value === null ? '' : value);

function sheetRows(t: TFunction, report: ExceptionsReport): string[][] {
  const figureHeads = EXCEPTION_KINDS.flatMap((kind) =>
    COUNT_ONLY.has(kind)
      ? [t(`exceptions.kinds.${kind}`)]
      : [t(`exceptions.kinds.${kind}`), `${t(`exceptions.kinds.${kind}`)} (${t('exceptions.amount')})`],
  );
  const figureCells = (figures: Record<ExceptionKind, ExceptionFigure>) =>
    EXCEPTION_KINDS.flatMap((kind) => {
      const figure = figures[kind];
      return COUNT_ONLY.has(kind) ? [String(figure.count)] : [String(figure.count), figure.amount ?? ''];
    });
  return [
    [`${t('exceptions.title')}: ${report.from} – ${report.to}`],
    [
      t('exceptions.user'),
      t('exceptions.username'),
      t('exceptions.sales'),
      ...figureHeads,
      t('exceptions.voidShare'),
      t('exceptions.discountShare'),
      t('exceptions.flagged'),
    ],
    ...report.users.map((u) => [
      u.user.fullName,
      u.user.username,
      u.sales,
      ...figureCells(u.figures),
      share(u.voidShare),
      share(u.discountShare),
      u.flags.map((flag) => t(`exceptions.flags.${flag}`)).join(', '),
    ]),
    [t('exceptions.total'), '', '', ...figureCells(report.totals)],
  ];
}

function exportReport(t: TFunction, report: ExceptionsReport, format: 'csv' | 'xlsx') {
  const name = `exceptions-${report.from}-${report.to}-${report.scope}`;
  const data = sheetRows(t, report);
  if (format === 'csv') {
    download(`${name}.csv`, writeCsv(data), 'text/csv;charset=utf-8');
    return;
  }
  const columns = data[1]!.length;
  const workbook = writeXlsx([
    {
      name: t('exceptions.sheet'),
      rows: data,
      numberColumns: Array.from({ length: columns - 3 }, (_, i) => i + 2),
      widths: [28, 14, ...Array.from({ length: columns - 3 }, () => 12), 20],
    },
  ]);
  download(`${name}.xlsx`, workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

interface Opened {
  user: ExceptionsUser;
  kind: ExceptionKind;
}

/**
 * `/reports/exceptions` (#138, FR-RPT-8): what a manager reviews by user for a period: drawer shortages and overages,
 * voids, returns, discounts (and those above the user's limit), lots chosen over FEFO, payment references taken
 * again, and stock adjustments above the role's limit. Each figure opens its documents. A user whose voids or
 * discounts are above the set share of what they rang up is flagged, and listed first.
 */
export function ExceptionsPage() {
  const { t } = useTranslation();
  const { branch } = useSignedIn();
  const period = useReportPeriod();
  const [opened, setOpened] = useState<Opened | null>(null);
  const report = useExceptionsReport(period.query);
  const data = period.query === null ? undefined : report.data;
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('exceptions.title')}</span>}
          actions={
            data && (
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <Button icon={Download} onClick={() => exportReport(t, data, 'xlsx')}>
                  {t('report.export')}
                </Button>
                <Button icon={Download} onClick={() => exportReport(t, data, 'csv')}>
                  {t('report.exportCsv')}
                </Button>
                <Button icon={Printer} onClick={() => window.print()}>
                  {t('report.print')}
                </Button>
              </div>
            )
          }
        />
        <ReportPeriodFields period={period} branchCode={branch.code} onChange={() => setOpened(null)} />
        {period.query === null ? (
          <p className="m-0 text-body text-text-muted">{t('report.chooseRange')}</p>
        ) : (
          <QueryState query={report}>
            {(loaded) => (
              <>
                <Limits report={loaded} />
                <Users report={loaded} opened={opened} onOpen={setOpened} />
                {opened && <Documents report={loaded} opened={opened} onClose={() => setOpened(null)} />}
              </>
            )}
          </QueryState>
        )}
      </section>
    </PageContainer>
  );
}

function Limits({ report }: { report: ExceptionsReport }) {
  const { t } = useTranslation();
  const limit = (value: number | null) => (value === null ? t('exceptions.noLimit') : `${value} %`);
  return (
    <p className="mt-0 mb-4 text-body text-text-muted">
      {t('exceptions.limits', { voids: limit(report.voidShareLimit), discounts: limit(report.discountShareLimit) })}
    </p>
  );
}

function Users({
  report,
  opened,
  onOpen,
}: {
  report: ExceptionsReport;
  opened: Opened | null;
  onOpen: (opened: Opened | null) => void;
}) {
  const { t } = useTranslation();
  const birr = useBirr();
  const figure = (value: ExceptionFigure) => (
    <>
      {value.count}
      {value.amount !== null && value.count > 0 && <span className="text-text-muted"> · {birr(value.amount)}</span>}
    </>
  );
  return (
    <>
      <Table caption={t('exceptions.caption')}>
        <thead>
          <tr>
            <Th>{t('exceptions.user')}</Th>
            <Th numeric>{t('exceptions.sales')}</Th>
            {EXCEPTION_KINDS.map((kind) => (
              <Th key={kind} numeric>
                {t(`exceptions.kinds.${kind}`)}
              </Th>
            ))}
            <Th numeric>{t('exceptions.voidShare')}</Th>
            <Th numeric>{t('exceptions.discountShare')}</Th>
          </tr>
        </thead>
        <tbody>
          {report.users.length === 0 && (
            <tr>
              <Td colSpan={EXCEPTION_KINDS.length + 4}>
                <EmptyState message={t('exceptions.empty')} />
              </Td>
            </tr>
          )}
          {report.users.map((u) => (
            <tr key={u.user.id}>
              <Th scope="row">
                {u.user.fullName} <span className="text-small font-normal text-text-muted">{u.user.username}</span>
                {u.flags.map((flag) => (
                  <span key={flag}>
                    {' '}
                    <Badge tone="warning">{t(`exceptions.flags.${flag}`)}</Badge>
                  </span>
                ))}
              </Th>
              <Td numeric>{birr(u.sales)}</Td>
              {EXCEPTION_KINDS.map((kind) => {
                const value = u.figures[kind];
                if (value.count === 0)
                  return (
                    <Td key={kind} numeric>
                      <span className="text-text-muted">0</span>
                    </Td>
                  );
                const isOpen = opened?.user.user.id === u.user.id && opened.kind === kind;
                return (
                  <Td key={kind} numeric>
                    <button
                      type="button"
                      className={linkButton}
                      aria-expanded={isOpen}
                      aria-label={t('exceptions.open', { kind: t(`exceptions.kinds.${kind}`), user: u.user.fullName })}
                      onClick={() => onOpen(isOpen ? null : { user: u, kind })}
                    >
                      {figure(value)}
                    </button>
                  </Td>
                );
              })}
              <Td numeric>{u.voidShare === null ? '—' : `${u.voidShare} %`}</Td>
              <Td numeric>{u.discountShare === null ? '—' : `${u.discountShare} %`}</Td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <TotalRow>
            <Th scope="row">{t('exceptions.total')}</Th>
            <Td />
            {EXCEPTION_KINDS.map((kind) => (
              <Td key={kind} numeric>
                {figure(report.totals[kind])}
              </Td>
            ))}
            <Td colSpan={2} />
          </TotalRow>
        </tfoot>
      </Table>
      <ReportNote>{t('exceptions.note')}</ReportNote>
    </>
  );
}

function DocumentNumber({ doc }: { doc: ExceptionDocument }) {
  const { t } = useTranslation();
  const label = doc.number ?? t(`exceptions.documentTypes.${doc.type}`, { defaultValue: doc.type });
  const page = PAGES[doc.type];
  return page ? (
    <Link to={page(doc.id)} className={textLink}>
      {label}
    </Link>
  ) : (
    <>{label}</>
  );
}

function Documents({ report, opened, onClose }: { report: ExceptionsReport; opened: Opened; onClose: () => void }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const [page, setPage] = useState(1);
  const documents = useExceptionDocuments({
    from: report.from,
    to: report.to,
    scope: report.scope,
    userId: opened.user.user.id,
    kind: opened.kind,
    page,
    pageSize: PAGE_SIZE,
  });
  const counted = COUNT_ONLY.has(opened.kind);
  return (
    <div className="print:hidden">
      <Card
        title={t('exceptions.documentsOf', {
          kind: t(`exceptions.kinds.${opened.kind}`),
          user: opened.user.user.fullName,
        })}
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
                      <Th>{t('pnl.branch')}</Th>
                      {!counted && <Th numeric>{t('exceptions.amount')}</Th>}
                      <Th>{t('exceptions.reason')}</Th>
                      <Th>{t('exceptions.approvedBy')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.documents.map((doc) => (
                      <tr key={`${doc.type}-${doc.id}-${doc.number ?? ''}`}>
                        <Th scope="row">
                          <DocumentNumber doc={doc} />
                        </Th>
                        <Td>{t(`exceptions.documentTypes.${doc.type}`, { defaultValue: doc.type })}</Td>
                        <Td>
                          <DateText value={doc.businessDate} />
                        </Td>
                        <Td>{doc.branchCode}</Td>
                        {!counted && <Td numeric>{doc.amount === null ? '—' : birr(doc.amount)}</Td>}
                        <Td>
                          {doc.note === null
                            ? '—'
                            : opened.kind === 'allergyOverride'
                              ? t(`allergies.overrideReasons.${doc.note}`, { defaultValue: doc.note })
                              : doc.note}
                        </Td>
                        <Td>{doc.approvedBy ?? '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow>
                      <Th scope="row" colSpan={counted ? 6 : 7}>
                        {t('exceptions.documentsTotal', { count: data.total })}
                      </Th>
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
