import {
  Money,
  pnlPeriodRange,
  previousPnlPeriod,
  STOCK_LOSS_LINES,
  type PnlDocumentType,
  type PnlLine,
  type ProfitAndLoss,
  type ProfitAndLossQuery,
} from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { download } from '../../components/imports/importFile.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import { writeXlsx } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { useBirr } from '../shifts/index.js';
import { useProfitAndLoss, useProfitAndLossDocuments } from './queries.js';

/** A line to open: which line, and for an expense, which category. */
interface Opened {
  line: PnlLine;
  categoryId?: string;
  label: string;
}

/** One row of the statement: an amount signed as it counts towards the net profit. */
interface Row {
  key: string;
  label: string;
  kind: 'item' | 'subtotal' | 'total' | 'note' | 'percent';
  current: string | null;
  previous?: string | null;
  open?: Opened;
}

const negate = (amount: string | null) => (amount === null ? null : Money.of(amount).negate().toFixed(2));

/** The statement's rows, with the period before alongside when there is one. */
function rowsOf(t: TFunction, am: boolean, current: ProfitAndLoss, previous: ProfitAndLoss | undefined): Row[] {
  const pick = <T,>(get: (report: ProfitAndLoss) => T) => ({
    current: get(current),
    ...(previous ? { previous: get(previous) } : {}),
  });
  const amount = (get: (report: ProfitAndLoss) => string | null, deducted = false) =>
    pick((report) => (deducted ? negate(get(report)) : get(report)));
  const open = (line: PnlLine, label: string, categoryId?: string): Opened => ({ line, label, categoryId });
  const rows: Row[] = [
    {
      key: 'sales',
      label: t('pnl.sales'),
      kind: 'item',
      ...amount((r) => r.revenue.sales),
      open: open('sales', t('pnl.sales')),
    },
    { key: 'discounts', label: t('pnl.discounts'), kind: 'note', ...amount((r) => r.revenue.discounts) },
    {
      key: 'returns',
      label: t('pnl.returns'),
      kind: 'item',
      ...amount((r) => r.revenue.returns, true),
      open: open('returns', t('pnl.returns')),
    },
    { key: 'rounding', label: t('pnl.rounding'), kind: 'item', ...amount((r) => r.revenue.rounding) },
    { key: 'netSales', label: t('pnl.netSales'), kind: 'subtotal', ...amount((r) => r.revenue.netSales) },
    { key: 'outputVat', label: t('pnl.outputVat'), kind: 'item', ...amount((r) => r.revenue.outputVat, true) },
    {
      key: 'netSalesExVat',
      label: t('pnl.netSalesExVat'),
      kind: 'subtotal',
      ...amount((r) => r.revenue.netSalesExVat),
    },
  ];
  if (current.costsShown) {
    rows.push(
      {
        key: 'costOfSales',
        label: t('pnl.costOfSales'),
        kind: 'item',
        ...amount((r) => r.costOfSales, true),
        open: open('cost_of_sales', t('pnl.costOfSales')),
      },
      { key: 'grossProfit', label: t('pnl.grossProfit'), kind: 'subtotal', ...amount((r) => r.grossProfit) },
      { key: 'grossMargin', label: t('pnl.grossMargin'), kind: 'percent', ...pick((r) => r.grossMarginPercent) },
    );
    const lossLines = STOCK_LOSS_LINES.filter((line) =>
      [current, previous].some((report) => report?.stockLosses?.lines.some((loss) => loss.line === line)),
    );
    const lossOf = (line: string) => (report: ProfitAndLoss) =>
      report.stockLosses?.lines.find((loss) => loss.line === line)?.amount ?? '0.00';
    for (const line of lossLines) {
      const label = t(`pnl.losses.${line}`);
      rows.push({ key: `loss-${line}`, label, kind: 'item', ...amount(lossOf(line), true), open: open(line, label) });
    }
    rows.push({
      key: 'stockLosses',
      label: t('pnl.stockLosses'),
      kind: 'subtotal',
      ...amount((r) => r.stockLosses?.total ?? null, true),
    });
  }
  const categories = new Map<string, string>();
  for (const report of [current, previous]) {
    for (const line of report?.expenses.lines ?? []) {
      categories.set(line.category.id, am ? line.category.nameAm : line.category.nameEn);
    }
  }
  for (const [id, label] of categories) {
    rows.push({
      key: `expense-${id}`,
      label,
      kind: 'item',
      ...amount((r) => r.expenses.lines.find((line) => line.category.id === id)?.amount ?? '0.00', true),
      open: open('expenses', label, id),
    });
  }
  rows.push(
    {
      key: 'purchaseVat',
      label: t('pnl.purchaseVat'),
      kind: 'item',
      ...amount((r) => r.expenses.purchaseVat, true),
      open: open('purchase_vat', t('pnl.purchaseVat')),
    },
    { key: 'expenses', label: t('pnl.expenses'), kind: 'subtotal', ...amount((r) => r.expenses.total, true) },
  );
  if (current.costsShown) {
    rows.push({ key: 'netProfit', label: t('pnl.netProfit'), kind: 'total', ...amount((r) => r.netProfit) });
  }
  return rows;
}

const change = (row: Row) =>
  row.kind === 'percent' || row.current === null || row.previous === undefined || row.previous === null
    ? null
    : Money.of(row.current).minus(Money.of(row.previous)).toFixed(2);

function exportStatement(t: TFunction, report: ProfitAndLoss, rows: Row[], compared: boolean): void {
  const header = [t('pnl.line'), t('pnl.thisPeriod'), ...(compared ? [t('pnl.previousPeriod'), t('pnl.change')] : [])];
  const body = rows.map((row) => [
    row.label,
    row.current ?? '',
    ...(compared ? [row.previous ?? '', change(row) ?? ''] : []),
  ]);
  const title = [`${t('pnl.title')}: ${report.from} – ${report.to}`];
  const workbook = writeXlsx([
    {
      name: t('pnl.sheet'),
      rows: [title, [t('pnl.notStatutory')], [], header, ...body],
      numberColumns: compared ? [1, 2, 3] : [1],
      widths: [40, 16, 16, 16],
    },
  ]);
  download(
    `profit-and-loss-${report.from}-${report.to}-${report.scope}.xlsx`,
    workbook,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

/**
 * `/profit-and-loss` (#130, FR-FIN-6): the owner's view of whether the pharmacy makes money, for a day, a month, an
 * Ethiopian fiscal year or any range, for the signed-in branch or every branch; compared with the period before,
 * exported to Excel and printed. A management report, not a statutory statement: every figure is read from the
 * documents and the stock ledger, and each line opens the documents behind it. Lot costs need costs.view.
 */
export function ProfitAndLossPage() {
  const { t } = useTranslation();
  const { branch } = useSignedIn();
  const period = useReportPeriod();
  const [compare, setCompare] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const { choice, query } = period;
  const previousQuery: ProfitAndLossQuery | null =
    query && compare ? { ...pnlPeriodRange(previousPnlPeriod(choice)), scope: query.scope } : null;
  const report = useProfitAndLoss(query);
  const previous = useProfitAndLoss(previousQuery);
  return (
    <section aria-labelledby="page-title" className="pnl">
      <h1 id="page-title">{t('pnl.title')}</h1>
      <p role="note" className="notice">
        {t('pnl.notStatutory')}
      </p>
      <ReportPeriodFields period={period} branchCode={branch.code} onChange={() => setOpened(null)}>
        <label className="checkbox">
          <input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)} />
          {t('pnl.compare')}
        </label>
      </ReportPeriodFields>
      {query === null ? (
        <p className="muted">{t('report.chooseRange')}</p>
      ) : (
        <QueryState query={report}>
          {(data) => (
            <Statement data={data} previous={compare ? previous.data : undefined} opened={opened} onOpen={setOpened} />
          )}
        </QueryState>
      )}
    </section>
  );
}

function Statement({
  data,
  previous,
  opened,
  onOpen,
}: {
  data: ProfitAndLoss;
  previous: ProfitAndLoss | undefined;
  opened: Opened | null;
  onOpen: (line: Opened | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const am = i18n.language === 'am';
  const rows = rowsOf(t, am, data, previous);
  const compared = previous !== undefined;
  const shown = (row: Row, value: string | null | undefined) =>
    value === null || value === undefined ? '—' : row.kind === 'percent' ? `${value} %` : birr(value);
  return (
    <>
      <p>
        <DateText value={data.from} /> – <DateText value={data.to} />
        {' · '}
        {data.branch ? `${data.branch.code} ${am ? data.branch.nameAm : data.branch.nameEn}` : t('pnl.scopes.all')}
        {previous && (
          <>
            {' · '}
            {t('pnl.comparedWith')} <DateText value={previous.from} /> – <DateText value={previous.to} />
          </>
        )}
      </p>
      {!data.costsShown && <p className="muted">{t('pnl.costsHidden')}</p>}
      <div className="no-print">
        <button type="button" onClick={() => exportStatement(t, data, rows, compared)}>
          {t('report.export')}
        </button>{' '}
        <button type="button" onClick={() => window.print()}>
          {t('report.print')}
        </button>
      </div>
      <div className="table-scroll">
        <table>
          <caption>{t('pnl.statement')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('pnl.line')}</th>
              <th scope="col" className="number">
                {t('pnl.thisPeriod')}
              </th>
              {compared && (
                <>
                  <th scope="col" className="number">
                    {t('pnl.previousPeriod')}
                  </th>
                  <th scope="col" className="number">
                    {t('pnl.change')}
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const strong = row.kind === 'subtotal' || row.kind === 'total';
              const cell = (value: string | null | undefined) =>
                strong ? <strong>{shown(row, value)}</strong> : shown(row, value);
              return (
                <tr key={row.key} className={row.kind === 'note' ? 'muted' : undefined}>
                  <th scope="row">
                    {row.open ? (
                      <button
                        type="button"
                        className="link"
                        aria-expanded={opened?.line === row.open.line && opened.categoryId === row.open.categoryId}
                        onClick={() => onOpen(row.open!)}
                      >
                        {row.label}
                      </button>
                    ) : strong ? (
                      <strong>{row.label}</strong>
                    ) : (
                      row.label
                    )}
                  </th>
                  <td className="number">{cell(row.current)}</td>
                  {compared && (
                    <>
                      <td className="number">{cell(row.previous)}</td>
                      <td className="number">{shown(row, change(row))}</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted">{t('pnl.scopeNote')}</p>
      {opened && (
        <Documents
          key={`${opened.line}-${opened.categoryId ?? ''}`}
          report={data}
          opened={opened}
          onClose={() => onOpen(null)}
        />
      )}
    </>
  );
}

const PAGE_SIZE = 50;

/** Where each kind of document is shown; returns and credit notes have no page of their own. */
const documentPath: Partial<Record<PnlDocumentType, (id: string) => string>> = {
  sale: (id) => `/sales/${id}/receipt`,
  stock_adjustment: (id) => `/stock-adjustments/${id}`,
  stock_count: (id) => `/stock-counts/${id}`,
  disposal: (id) => `/disposals/${id}`,
  expense: (id) => `/expenses/${id}`,
  supplier_invoice: (id) => `/payables/invoices/${id}`,
};

function Documents({ report, opened, onClose }: { report: ProfitAndLoss; opened: Opened; onClose: () => void }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const [page, setPage] = useState(1);
  const documents = useProfitAndLossDocuments({
    from: report.from,
    to: report.to,
    scope: report.scope,
    line: opened.line,
    ...(opened.categoryId ? { categoryId: opened.categoryId } : {}),
    page,
    pageSize: PAGE_SIZE,
  });
  return (
    <section aria-labelledby="documents-title" className="no-print">
      <h2 id="documents-title">{t('pnl.documentsOf', { line: opened.label })}</h2>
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
                      {t('pnl.amount')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.documents.map((doc) => {
                    const path = documentPath[doc.type];
                    return (
                      <tr key={`${doc.type}-${doc.id}`}>
                        <th scope="row">{path ? <Link to={path(doc.id)}>{doc.number}</Link> : doc.number}</th>
                        <td>{t(`pnl.documentTypes.${doc.type}`)}</td>
                        <td>
                          <DateText value={doc.businessDate} />
                        </td>
                        <td>{doc.branchCode}</td>
                        <td className="number">{birr(doc.amount)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={4}>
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
