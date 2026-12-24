import {
  EXCEPTION_KINDS,
  type ExceptionDocument,
  type ExceptionFigure,
  type ExceptionKind,
  type ExceptionsReport,
  type ExceptionsUser,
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
  return (
    <section aria-labelledby="page-title" className="exceptions">
      <h1 id="page-title">{t('exceptions.title')}</h1>
      <ReportPeriodFields period={period} branchCode={branch.code} onChange={() => setOpened(null)} />
      {period.query === null ? (
        <p className="muted">{t('report.chooseRange')}</p>
      ) : (
        <QueryState query={report}>
          {(data) => (
            <>
              <p className="actions no-print">
                <button type="button" onClick={() => exportReport(t, data, 'xlsx')}>
                  {t('report.export')}
                </button>{' '}
                <button type="button" onClick={() => exportReport(t, data, 'csv')}>
                  {t('report.exportCsv')}
                </button>{' '}
                <button type="button" onClick={() => window.print()}>
                  {t('report.print')}
                </button>
              </p>
              <Limits report={data} />
              <Users report={data} opened={opened} onOpen={setOpened} />
              {opened && <Documents report={data} opened={opened} onClose={() => setOpened(null)} />}
            </>
          )}
        </QueryState>
      )}
    </section>
  );
}

function Limits({ report }: { report: ExceptionsReport }) {
  const { t } = useTranslation();
  const limit = (value: number | null) => (value === null ? t('exceptions.noLimit') : `${value} %`);
  return (
    <p className="muted">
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
      {value.amount !== null && value.count > 0 && <span className="muted"> · {birr(value.amount)}</span>}
    </>
  );
  return (
    <div className="table-scroll">
      <table>
        <caption>{t('exceptions.caption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('exceptions.user')}</th>
            <th scope="col" className="number">
              {t('exceptions.sales')}
            </th>
            {EXCEPTION_KINDS.map((kind) => (
              <th key={kind} scope="col" className="number">
                {t(`exceptions.kinds.${kind}`)}
              </th>
            ))}
            <th scope="col" className="number">
              {t('exceptions.voidShare')}
            </th>
            <th scope="col" className="number">
              {t('exceptions.discountShare')}
            </th>
          </tr>
        </thead>
        <tbody>
          {report.users.length === 0 && (
            <tr>
              <td colSpan={EXCEPTION_KINDS.length + 4} className="muted">
                {t('exceptions.empty')}
              </td>
            </tr>
          )}
          {report.users.map((u) => (
            <tr key={u.user.id} className={u.flags.length > 0 ? 'warning' : undefined}>
              <th scope="row">
                {u.user.fullName} <span className="muted">{u.user.username}</span>
                {u.flags.map((flag) => (
                  <span key={flag} className="badge">
                    {' '}
                    {t(`exceptions.flags.${flag}`)}
                  </span>
                ))}
              </th>
              <td className="number">{birr(u.sales)}</td>
              {EXCEPTION_KINDS.map((kind) => {
                const value = u.figures[kind];
                if (value.count === 0)
                  return (
                    <td key={kind} className="number muted">
                      0
                    </td>
                  );
                const isOpen = opened?.user.user.id === u.user.id && opened.kind === kind;
                return (
                  <td key={kind} className="number">
                    <button
                      type="button"
                      className="link"
                      aria-expanded={isOpen}
                      aria-label={t('exceptions.open', { kind: t(`exceptions.kinds.${kind}`), user: u.user.fullName })}
                      onClick={() => onOpen(isOpen ? null : { user: u, kind })}
                    >
                      {figure(value)}
                    </button>
                  </td>
                );
              })}
              <td className="number">{u.voidShare === null ? '—' : `${u.voidShare} %`}</td>
              <td className="number">{u.discountShare === null ? '—' : `${u.discountShare} %`}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{t('exceptions.total')}</th>
            <td />
            {EXCEPTION_KINDS.map((kind) => (
              <td key={kind} className="number">
                {figure(report.totals[kind])}
              </td>
            ))}
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
      <p className="muted">{t('exceptions.note')}</p>
    </div>
  );
}

function DocumentNumber({ doc }: { doc: ExceptionDocument }) {
  const { t } = useTranslation();
  const label = doc.number ?? t(`exceptions.documentTypes.${doc.type}`, { defaultValue: doc.type });
  const page = PAGES[doc.type];
  return page ? <Link to={page(doc.id)}>{label}</Link> : <>{label}</>;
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
    <section aria-labelledby="documents-title" className="no-print">
      <h2 id="documents-title">
        {t('exceptions.documentsOf', { kind: t(`exceptions.kinds.${opened.kind}`), user: opened.user.user.fullName })}
      </h2>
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
                    {!counted && (
                      <th scope="col" className="number">
                        {t('exceptions.amount')}
                      </th>
                    )}
                    <th scope="col">{t('exceptions.reason')}</th>
                    <th scope="col">{t('exceptions.approvedBy')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.documents.map((doc) => (
                    <tr key={`${doc.type}-${doc.id}-${doc.number ?? ''}`}>
                      <th scope="row">
                        <DocumentNumber doc={doc} />
                      </th>
                      <td>{t(`exceptions.documentTypes.${doc.type}`, { defaultValue: doc.type })}</td>
                      <td>
                        <DateText value={doc.businessDate} />
                      </td>
                      <td>{doc.branchCode}</td>
                      {!counted && <td className="number">{doc.amount === null ? '—' : birr(doc.amount)}</td>}
                      <td>
                        {doc.note === null
                          ? '—'
                          : opened.kind === 'allergyOverride'
                            ? t(`allergies.overrideReasons.${doc.note}`, { defaultValue: doc.note })
                            : doc.note}
                      </td>
                      <td>{doc.approvedBy ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={counted ? 6 : 7}>
                      {t('exceptions.documentsTotal', { count: data.total })}
                    </th>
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
