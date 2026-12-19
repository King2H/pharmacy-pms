import { formatExpiry, Money, type StockMovements, type StockMovementsQuery } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { download } from '../../components/imports/importFile.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import { writeCsv } from '../../lib/csv.js';
import { writeXlsx } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { localName, ProductPicker } from '../catalogue/index.js';
import { DocumentLink } from './DocumentLink.js';
import { useStockMovements } from './queries.js';

type Language = 'am' | 'en';

const movementName = (t: TFunction, type: string) => t(`batches.movements.${type}`, { defaultValue: type });

function sheetRows(t: TFunction, language: Language, report: StockMovements): string[][] {
  const costs = report.costsShown;
  return [
    [
      `${t('stockMovements.title')}: ${report.product.brandName} (${report.product.internalCode})` +
        (report.lot ? ` · ${report.lot.batchNo}` : ''),
      `${report.from} – ${report.to}`,
    ],
    [t('stockMovements.opening'), String(report.opening)],
    [
      t('stockMovements.date'),
      t('stockMovements.document'),
      t('stockMovements.movement'),
      t('stockMovements.location'),
      t('stockMovements.batch'),
      t('stockMovements.in'),
      t('stockMovements.out'),
      t('stockMovements.balance'),
      ...(costs ? [t('stockMovements.unitCost'), t('stockMovements.value')] : []),
    ],
    ...report.rows.map((row) => [
      row.businessDate,
      row.document.number ?? row.document.type,
      movementName(t, row.movementType),
      `${report.scope === 'all' ? `${row.branchCode} · ` : ''}${localName(row.location, language)}`,
      row.lot.batchNo,
      String(row.quantityIn),
      String(row.quantityOut),
      String(row.balance),
      ...(costs ? [row.unitCost ?? '', row.value ?? ''] : []),
    ]),
    [
      t('stockMovements.closing'),
      '',
      '',
      '',
      '',
      String(report.totalIn),
      String(report.totalOut),
      String(report.closing),
    ],
  ];
}

function exportReport(t: TFunction, language: Language, report: StockMovements, format: 'csv' | 'xlsx') {
  const name = `stock-movements-${report.product.internalCode}-${report.from}-${report.to}-${report.scope}`;
  const data = sheetRows(t, language, report);
  if (format === 'csv') {
    download(`${name}.csv`, writeCsv(data), 'text/csv;charset=utf-8');
    return;
  }
  const workbook = writeXlsx([
    {
      name: t('stockMovements.sheet'),
      rows: data,
      numberColumns: report.costsShown ? [5, 6, 7, 8, 9] : [5, 6, 7],
      widths: [12, 18, 24, 24, 14, 10, 10, 10, 12, 14],
    },
  ]);
  download(`${name}.xlsx`, workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

/**
 * `/stock-movements` (#137, FR-RPT-2): every ledger movement of a product, or of one of its lots, in a period, with the
 * balance before it and after each movement. Ending today, the closing balance is the stock on hand. The product and
 * lot are in the address, so a report can link here.
 */
export function StockMovementsPage() {
  const { t, i18n } = useTranslation();
  const { branch } = useSignedIn();
  const period = useReportPeriod();
  const [params, setParams] = useSearchParams();
  const productId = params.get('productId');
  const lotId = params.get('lotId');
  const query: StockMovementsQuery | null =
    period.query && productId ? { ...period.query, productId, ...(lotId ? { lotId } : {}) } : null;
  const report = useStockMovements(query);
  const language: Language = i18n.language === 'am' ? 'am' : 'en';
  const choose = (next: { productId: string; lotId?: string } | null) =>
    setParams(next ? { productId: next.productId, ...(next.lotId ? { lotId: next.lotId } : {}) } : {});
  return (
    <section aria-labelledby="page-title" className="stock-movements">
      <h1 id="page-title">{t('stockMovements.title')}</h1>
      <div className="no-print">
        {productId ? (
          <p>
            <button type="button" onClick={() => choose(null)}>
              {t('stockMovements.otherProduct')}
            </button>
          </p>
        ) : (
          <ProductPicker autoFocus onPick={(picked) => choose({ productId: picked.id })} />
        )}
      </div>
      <ReportPeriodFields period={period} branchCode={branch.code} />
      {query === null ? (
        <p className="muted">{productId ? t('report.chooseRange') : t('stockMovements.chooseProduct')}</p>
      ) : (
        <QueryState query={report}>
          {(data) => (
            <>
              <h2>
                {data.product.brandName} <span className="muted">{data.product.internalCode}</span>
                {data.lot && ` · ${t('stockMovements.lotOnly', { batchNo: data.lot.batchNo })}`}
              </h2>
              {data.lot && (
                <p className="no-print">
                  <button type="button" onClick={() => choose({ productId: data.product.id })}>
                    {t('stockMovements.allLots')}
                  </button>
                </p>
              )}
              <p className="actions no-print">
                <button type="button" onClick={() => exportReport(t, language, data, 'xlsx')}>
                  {t('report.export')}
                </button>{' '}
                <button type="button" onClick={() => exportReport(t, language, data, 'csv')}>
                  {t('report.exportCsv')}
                </button>{' '}
                <button type="button" onClick={() => window.print()}>
                  {t('report.print')}
                </button>
              </p>
              <dl className="summary">
                <dt>{t('stockMovements.opening')}</dt>
                <dd>{data.opening}</dd>
                <dt>{t('stockMovements.in')}</dt>
                <dd>{data.totalIn}</dd>
                <dt>{t('stockMovements.out')}</dt>
                <dd>{data.totalOut}</dd>
                <dt>{t('stockMovements.closing')}</dt>
                <dd>
                  <strong>{data.closing}</strong>
                </dd>
              </dl>
              {data.truncated && (
                <p className="warning">{t('stockMovements.truncated', { number: data.rows.length })}</p>
              )}
              <Rows
                report={data}
                language={language}
                onLot={(id) => choose({ productId: data.product.id, lotId: id })}
              />
              <p className="muted">{t('stockMovements.note')}</p>
            </>
          )}
        </QueryState>
      )}
    </section>
  );
}

function Rows({
  report,
  language,
  onLot,
}: {
  report: StockMovements;
  language: Language;
  onLot: (lotId: string) => void;
}) {
  const { t } = useTranslation();
  const costs = report.costsShown;
  return (
    <div className="table-scroll">
      <table>
        <caption>{t('stockMovements.caption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('stockMovements.date')}</th>
            <th scope="col">{t('stockMovements.document')}</th>
            <th scope="col">{t('stockMovements.movement')}</th>
            <th scope="col">{t('stockMovements.location')}</th>
            <th scope="col">{t('stockMovements.batch')}</th>
            <th scope="col" className="number">
              {t('stockMovements.in')}
            </th>
            <th scope="col" className="number">
              {t('stockMovements.out')}
            </th>
            <th scope="col" className="number">
              {t('stockMovements.balance')}
            </th>
            {costs && (
              <>
                <th scope="col" className="number">
                  {t('stockMovements.unitCost')}
                </th>
                <th scope="col" className="number">
                  {t('stockMovements.value')}
                </th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" colSpan={7}>
              {t('stockMovements.opening')}
            </th>
            <td className="number">{report.opening}</td>
            {costs && <td colSpan={2} />}
          </tr>
          {report.rows.length === 0 && (
            <tr>
              <td colSpan={costs ? 10 : 8} className="muted">
                {t('stockMovements.empty')}
              </td>
            </tr>
          )}
          {report.rows.map((row) => (
            <tr key={row.id}>
              <td>
                <DateText value={row.businessDate} />
              </td>
              <th scope="row">
                <DocumentLink document={row.document} />
              </th>
              <td>{movementName(t, row.movementType)}</td>
              <td>
                {report.scope === 'all' && `${row.branchCode} · `}
                {localName(row.location, language)}
              </td>
              <td>
                {report.lot ? (
                  row.lot.batchNo
                ) : (
                  <button
                    type="button"
                    className="link"
                    title={t('stockMovements.onlyThisLot')}
                    onClick={() => onLot(row.lot.id)}
                  >
                    {row.lot.batchNo}
                  </button>
                )}{' '}
                <span className="muted">
                  {formatExpiry({ date: row.lot.expiryDate, precision: row.lot.expiryPrecision })}
                </span>
              </td>
              <td className="number">{row.quantityIn || ''}</td>
              <td className="number">{row.quantityOut || ''}</td>
              <td className="number">
                <strong>{row.balance}</strong>
              </td>
              {costs && (
                <>
                  <td className="number">{row.unitCost && Money.of(row.unitCost).format(language, 4)}</td>
                  <td className="number">{row.value && Money.of(row.value).format(language)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={5}>
              {t('stockMovements.closing')}
            </th>
            <td className="number">{report.totalIn}</td>
            <td className="number">{report.totalOut}</td>
            <td className="number">
              <strong>{report.closing}</strong>
            </td>
            {costs && <td colSpan={2} />}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
