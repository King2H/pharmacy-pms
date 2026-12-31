import { formatExpiry, Money, type StockMovements, type StockMovementsQuery } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { download } from '../../components/imports/importFile.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportButtons } from '../../components/ReportButtons.js';
import { ReportNote } from '../../components/ReportNote.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import {
  Button,
  EmptyState,
  Notice,
  PageContainer,
  PageHeader,
  SummaryStrip,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import { linkButton } from '../../components/ui/styles.js';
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
  const data = query === null ? undefined : report.data;
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('stockMovements.title')}</span>}
          actions={data && <ReportButtons exportTo={(format) => exportReport(t, language, data, format)} />}
        />
        <div className="mb-4 print:hidden">
          {productId ? (
            <Button onClick={() => choose(null)}>{t('stockMovements.otherProduct')}</Button>
          ) : (
            <ProductPicker autoFocus onPick={(picked) => choose({ productId: picked.id })} />
          )}
        </div>
        <ReportPeriodFields period={period} branchCode={branch.code} />
        {query === null ? (
          <p className="m-0 text-body text-text-muted">
            {productId ? t('report.chooseRange') : t('stockMovements.chooseProduct')}
          </p>
        ) : (
          <QueryState query={report}>
            {(loaded) => (
              <>
                <h2 className="mt-0 mb-3 text-section font-semibold text-text">
                  {loaded.product.brandName}{' '}
                  <span className="font-normal text-text-muted">{loaded.product.internalCode}</span>
                  {loaded.lot && ` · ${t('stockMovements.lotOnly', { batchNo: loaded.lot.batchNo })}`}
                </h2>
                {loaded.lot && (
                  <div className="mb-4 print:hidden">
                    <Button onClick={() => choose({ productId: loaded.product.id })}>
                      {t('stockMovements.allLots')}
                    </Button>
                  </div>
                )}
                <SummaryStrip
                  items={[
                    { label: t('stockMovements.opening'), value: loaded.opening },
                    { label: t('stockMovements.in'), value: loaded.totalIn },
                    { label: t('stockMovements.out'), value: loaded.totalOut },
                    { label: t('stockMovements.closing'), value: loaded.closing },
                  ]}
                />
                {loaded.truncated && (
                  <Notice tone="warning" standing>
                    {t('stockMovements.truncated', { number: loaded.rows.length })}
                  </Notice>
                )}
                <Rows
                  report={loaded}
                  language={language}
                  onLot={(id) => choose({ productId: loaded.product.id, lotId: id })}
                />
                <ReportNote>{t('stockMovements.note')}</ReportNote>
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
    <Table caption={t('stockMovements.caption')}>
      <thead>
        <tr>
          <Th>{t('stockMovements.date')}</Th>
          <Th>{t('stockMovements.document')}</Th>
          <Th>{t('stockMovements.movement')}</Th>
          <Th>{t('stockMovements.location')}</Th>
          <Th>{t('stockMovements.batch')}</Th>
          <Th numeric>{t('stockMovements.in')}</Th>
          <Th numeric>{t('stockMovements.out')}</Th>
          <Th numeric>{t('stockMovements.balance')}</Th>
          {costs && (
            <>
              <Th numeric>{t('stockMovements.unitCost')}</Th>
              <Th numeric>{t('stockMovements.value')}</Th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        <tr>
          <Th scope="row" colSpan={7}>
            {t('stockMovements.opening')}
          </Th>
          <Td numeric>{report.opening}</Td>
          {costs && <Td colSpan={2} />}
        </tr>
        {report.rows.length === 0 && (
          <tr>
            <Td colSpan={costs ? 10 : 8}>
              <EmptyState message={t('stockMovements.empty')} />
            </Td>
          </tr>
        )}
        {report.rows.map((row) => (
          <tr key={row.id}>
            <Td>
              <DateText value={row.businessDate} />
            </Td>
            <Th scope="row">
              <DocumentLink document={row.document} />
            </Th>
            <Td>{movementName(t, row.movementType)}</Td>
            <Td>
              {report.scope === 'all' && `${row.branchCode} · `}
              {localName(row.location, language)}
            </Td>
            <Td>
              {report.lot ? (
                row.lot.batchNo
              ) : (
                <button
                  type="button"
                  className={linkButton}
                  title={t('stockMovements.onlyThisLot')}
                  onClick={() => onLot(row.lot.id)}
                >
                  {row.lot.batchNo}
                </button>
              )}{' '}
              <span className="text-small text-text-muted">
                {formatExpiry({ date: row.lot.expiryDate, precision: row.lot.expiryPrecision })}
              </span>
            </Td>
            <Td numeric>{row.quantityIn || ''}</Td>
            <Td numeric>{row.quantityOut || ''}</Td>
            <Td numeric>
              <strong className="font-semibold">{row.balance}</strong>
            </Td>
            {costs && (
              <>
                <Td numeric>{row.unitCost && Money.of(row.unitCost).format(language, 4)}</Td>
                <Td numeric>{row.value && Money.of(row.value).format(language)}</Td>
              </>
            )}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <TotalRow>
          <Th scope="row" colSpan={5}>
            {t('stockMovements.closing')}
          </Th>
          <Td numeric>{report.totalIn}</Td>
          <Td numeric>{report.totalOut}</Td>
          <Td numeric>{report.closing}</Td>
          {costs && <Td colSpan={2} />}
        </TotalRow>
      </tfoot>
    </Table>
  );
}
