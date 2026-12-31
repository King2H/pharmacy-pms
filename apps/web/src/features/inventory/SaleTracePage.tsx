import { formatExpiry, type SaleTrace } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import { EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import type { SheetData } from '../../lib/xlsx.js';
import { DocumentLink } from './DocumentLink.js';
import { useSaleTrace } from './queries.js';

/** One row per lot a line took and goods receipt of its batch: what a supplier recall or complaint asks for. */
function saleTraceSheet(t: TFunction, trace: SaleTrace): SheetData {
  const rows: string[][] = [];
  for (const line of trace.lines)
    for (const lot of line.lots) {
      const base = [
        String(line.lineNo),
        `${line.product.internalCode} ${line.product.brandName}`,
        lot.batch.batchNo,
        formatExpiry({ date: lot.batch.expiryDate, precision: lot.batch.expiryPrecision }),
        String(lot.quantity),
        t(`batches.sources.${lot.source}`),
        lot.document.number ?? t(`batches.docTypes.${lot.document.type}`, { defaultValue: lot.document.type }),
      ];
      if (lot.receipts.length === 0) rows.push([...base, '', '', '', '']);
      for (const receipt of lot.receipts)
        rows.push([
          ...base,
          receipt.document.number ?? '',
          receipt.receivedOn,
          `${receipt.supplier.code} ${receipt.supplier.name}`,
          receipt.supplierInvoiceNo ?? '',
        ]);
    }
  return {
    name: t('batchTrace.traceSheet'),
    rows: [
      [
        t('batchTrace.line'),
        t('batchTrace.product'),
        t('batches.batchNo'),
        t('batches.expiry'),
        t('batches.quantity'),
        t('batches.source'),
        t('batchTrace.cameIn'),
        t('batchTrace.receipt'),
        t('batches.received'),
        t('batchTrace.supplier'),
        t('batchTrace.supplierInvoice'),
      ],
      ...rows,
    ],
    numberColumns: [0, 4],
    widths: [6, 30, 16, 10, 10, 16, 20, 20, 12, 30, 18],
  };
}

/**
 * `/sales/:id/trace` (#140, FR-BAT-5): backward trace, the batches each line of a sale took and where they came from:
 * the document that brought each lot in, and every goods receipt of the batch at this branch with its supplier, so a
 * lot from opening stock or a customer return still leads to a supplier.
 */
export function SaleTracePage() {
  const { id = '' } = useParams();
  const trace = useSaleTrace(id);
  return <QueryState query={trace}>{(found) => <SaleTraceView trace={found} />}</QueryState>;
}

function SaleTraceView({ trace }: { trace: SaleTrace }) {
  const { t } = useTranslation();
  const { sale, lines } = trace;
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('batchTrace.traceTitle', { number: sale.number })}</span>}
          description={
            <>
              <DateText value={sale.businessDate} /> · {t('batchTrace.traceExplain')}
            </>
          }
        />
        {lines.length === 0 ? (
          <EmptyState message={t('batchTrace.noLots')} />
        ) : (
          <>
            <ReportActions file={`sale-${sale.number}-trace`} sheet={() => saleTraceSheet(t, trace)} />
            <Table>
              <thead>
                <tr>
                  <Th>{t('batchTrace.product')}</Th>
                  <Th>{t('batches.batchNo')}</Th>
                  <Th>{t('batches.expiry')}</Th>
                  <Th numeric>{t('batches.quantity')}</Th>
                  <Th>{t('batchTrace.cameIn')}</Th>
                  <Th>{t('batchTrace.suppliers')}</Th>
                </tr>
              </thead>
              <tbody>
                {lines.flatMap((line) =>
                  line.lots.map((lot, index) => (
                    <tr key={`${line.lineNo}-${lot.lotId}`}>
                      <Td>{index === 0 && `${line.lineNo}. ${line.product.brandName}`}</Td>
                      <Td>
                        <Link to={`/batches/${lot.batch.id}/sales`} className={textLink}>
                          {lot.batch.batchNo}
                        </Link>
                      </Td>
                      <Td>{formatExpiry({ date: lot.batch.expiryDate, precision: lot.batch.expiryPrecision })}</Td>
                      <Td numeric>{lot.quantity}</Td>
                      <Td>
                        {t(`batches.sources.${lot.source}`)}: <DocumentLink document={lot.document} />
                      </Td>
                      <Td>
                        {lot.receipts.length === 0 ? (
                          t('batchTrace.noReceipt')
                        ) : (
                          <ul className="m-0 list-none p-0">
                            {lot.receipts.map((receipt) => (
                              <li key={receipt.document.id}>
                                {receipt.supplier.name} ·{' '}
                                <DocumentLink document={{ ...receipt.document, party: null }} /> (
                                <DateText value={receipt.receivedOn} />
                                {receipt.supplierInvoiceNo &&
                                  `, ${t('batchTrace.invoice', { number: receipt.supplierInvoiceNo })}`}
                                )
                              </li>
                            ))}
                          </ul>
                        )}
                      </Td>
                    </tr>
                  )),
                )}
              </tbody>
            </Table>
          </>
        )}
      </section>
    </PageContainer>
  );
}
