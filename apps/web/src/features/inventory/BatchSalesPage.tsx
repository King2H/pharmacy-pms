import { formatExpiry, type BatchSales } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import { Badge, EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import type { SheetData } from '../../lib/xlsx.js';
import { useBatchSales } from './queries.js';

/** The sales of a batch as one sheet, quantities as numbers; patient columns only for those who see patients. */
function batchSalesSheet(t: TFunction, trace: BatchSales): SheetData {
  const withPatients = trace.patientsShown;
  // Sales under a batch linked by a correction (#167) say which batch number they went out under.
  const linked = trace.linkedBatches.length > 0;
  return {
    name: t('batchTrace.salesSheet'),
    rows: [
      [
        t('batchTrace.sale'),
        t('batchTrace.date'),
        ...(linked ? [t('batchTrace.batch')] : []),
        t('batchTrace.given'),
        t('batchTrace.returned'),
        t('batchTrace.voided'),
        t('batchTrace.customer'),
        t('batchTrace.customerPhone'),
        t('batchTrace.prescription'),
        ...(withPatients ? [t('batchTrace.patient'), t('batchTrace.patientPhone')] : []),
      ],
      ...trace.sales.map((sale) => [
        sale.sale.number,
        sale.businessDate,
        ...(linked ? [sale.batchNos.join(', ')] : []),
        String(sale.given),
        String(sale.returned),
        sale.voided ? t('batchTrace.yes') : '',
        sale.customer ? `${sale.customer.code} ${sale.customer.name}` : '',
        sale.customer?.phone ?? '',
        sale.prescription?.number ?? '',
        ...(withPatients
          ? [sale.patient ? `${sale.patient.code} ${sale.patient.fullName}` : '', sale.patient?.phone ?? '']
          : []),
      ]),
    ],
    numberColumns: linked ? [3, 4] : [2, 3],
    widths: [20, 12, ...(linked ? [14] : []), 10, 10, 8, 28, 14, 18, 28, 14],
  };
}

/**
 * `/batches/:id/sales` (#140, FR-BAT-5): forward trace, every sale that took the batch at this branch, with the credit
 * customer and, for those who may see patients, the patient it was dispensed to; a recall's contact list. Read from the
 * ledger, so it always agrees with the batch's movements.
 */
export function BatchSalesPage() {
  const { id = '' } = useParams();
  const trace = useBatchSales(id);
  return <QueryState query={trace}>{(found) => <BatchSalesView trace={found} />}</QueryState>;
}

function BatchSalesView({ trace }: { trace: BatchSales }) {
  const { t } = useTranslation();
  const { batch, linkedBatches, sales, totals, patientsShown } = trace;
  const linked = linkedBatches.length > 0;
  const none = t('common.none');
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: `/batches/${batch.id}`, label: t('batchTrace.backToBatch') }}
          title={
            <span id="page-title">
              {t('batchTrace.salesTitle', { batchNo: batch.batchNo, product: batch.product.brandName })}
            </span>
          }
          description={
            <>
              {batch.product.internalCode} · {t('batches.expiry')}{' '}
              {formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}
            </>
          }
        />
        <p className="mt-0 mb-4 text-body text-text-muted">{t('batchTrace.salesExplain')}</p>
        {linked && (
          <p className="mt-0 mb-4 text-body text-text">
            {t('batchTrace.linked')}{' '}
            {linkedBatches.map((other, index) => (
              <span key={other.id}>
                {index > 0 && ', '}
                <Link to={`/batches/${other.id}`} className={textLink}>
                  {other.batchNo}
                </Link>{' '}
                ({formatExpiry({ date: other.expiryDate, precision: other.expiryPrecision })})
              </span>
            ))}
          </p>
        )}
        {!patientsShown && <p className="mt-0 mb-4 text-body text-text-muted">{t('batchTrace.patientsHidden')}</p>}
        {sales.length === 0 ? (
          <EmptyState message={t('batchTrace.noSales')} />
        ) : (
          <>
            <p role="status" className="mt-0 mb-4 text-body text-text">
              {t('batchTrace.totals', {
                count: sales.length,
                given: totals.given,
                returned: totals.returned,
                net: totals.net,
              })}
            </p>
            <ReportActions file={`batch-${batch.batchNo}-sales`} sheet={() => batchSalesSheet(t, trace)} />
            <Table>
              <thead>
                <tr>
                  <Th>{t('batchTrace.sale')}</Th>
                  <Th>{t('batchTrace.date')}</Th>
                  {linked && <Th>{t('batchTrace.batch')}</Th>}
                  <Th numeric>{t('batchTrace.given')}</Th>
                  <Th numeric>{t('batchTrace.returned')}</Th>
                  <Th>{t('batchTrace.customer')}</Th>
                  <Th>{t('batchTrace.prescription')}</Th>
                  {patientsShown && <Th>{t('batchTrace.patient')}</Th>}
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr key={sale.sale.id}>
                    <Td>
                      <Link to={`/sales/${sale.sale.id}/trace`} className={textLink}>
                        {sale.sale.number}
                      </Link>
                      {sale.voided && (
                        <>
                          {' '}
                          <Badge>{t('batchTrace.voided')}</Badge>
                        </>
                      )}
                    </Td>
                    <Td>
                      <DateText value={sale.businessDate} />
                    </Td>
                    {linked && <Td>{sale.batchNos.join(', ')}</Td>}
                    <Td numeric>{sale.given}</Td>
                    <Td numeric>{sale.returned || ''}</Td>
                    <Td>
                      {sale.customer ? (
                        <>
                          {sale.customer.name}
                          {sale.customer.phone && ` · ${sale.customer.phone}`}
                        </>
                      ) : (
                        none
                      )}
                    </Td>
                    <Td>
                      {sale.prescription === null ? (
                        none
                      ) : patientsShown ? (
                        <Link to={`/prescriptions/${sale.prescription.id}`} className={textLink}>
                          {sale.prescription.number}
                        </Link>
                      ) : (
                        sale.prescription.number
                      )}
                    </Td>
                    {patientsShown && (
                      <Td>
                        {sale.patient ? (
                          <>
                            <Link to={`/patients/${sale.patient.id}/dispensing`} className={textLink}>
                              {sale.patient.fullName}
                            </Link>
                            {sale.patient.phone && ` · ${sale.patient.phone}`}
                          </>
                        ) : (
                          none
                        )}
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </section>
    </PageContainer>
  );
}
