import { formatExpiry, type BatchSales } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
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
    <section aria-labelledby="page-title">
      <p className="no-print">
        <Link to={`/batches/${batch.id}`}>{t('batchTrace.backToBatch')}</Link>
      </p>
      <h1 id="page-title">
        {t('batchTrace.salesTitle', { batchNo: batch.batchNo, product: batch.product.brandName })}
      </h1>
      <p className="muted">
        {batch.product.internalCode} · {t('batches.expiry')}{' '}
        {formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}
      </p>
      <p className="muted">{t('batchTrace.salesExplain')}</p>
      {linked && (
        <p>
          {t('batchTrace.linked')}{' '}
          {linkedBatches.map((other, index) => (
            <span key={other.id}>
              {index > 0 && ', '}
              <Link to={`/batches/${other.id}`}>{other.batchNo}</Link> (
              {formatExpiry({ date: other.expiryDate, precision: other.expiryPrecision })})
            </span>
          ))}
        </p>
      )}
      {!patientsShown && <p className="muted">{t('batchTrace.patientsHidden')}</p>}
      {sales.length === 0 ? (
        <p className="muted">{t('batchTrace.noSales')}</p>
      ) : (
        <>
          <p role="status">
            {t('batchTrace.totals', {
              count: sales.length,
              given: totals.given,
              returned: totals.returned,
              net: totals.net,
            })}
          </p>
          <ReportActions file={`batch-${batch.batchNo}-sales`} sheet={() => batchSalesSheet(t, trace)} />
          <table>
            <thead>
              <tr>
                <th scope="col">{t('batchTrace.sale')}</th>
                <th scope="col">{t('batchTrace.date')}</th>
                {linked && <th scope="col">{t('batchTrace.batch')}</th>}
                <th scope="col" className="number">
                  {t('batchTrace.given')}
                </th>
                <th scope="col" className="number">
                  {t('batchTrace.returned')}
                </th>
                <th scope="col">{t('batchTrace.customer')}</th>
                <th scope="col">{t('batchTrace.prescription')}</th>
                {patientsShown && <th scope="col">{t('batchTrace.patient')}</th>}
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => (
                <tr key={sale.sale.id}>
                  <td>
                    <Link to={`/sales/${sale.sale.id}/trace`}>{sale.sale.number}</Link>
                    {sale.voided && <span className="badge">{t('batchTrace.voided')}</span>}
                  </td>
                  <td>
                    <DateText value={sale.businessDate} />
                  </td>
                  {linked && <td>{sale.batchNos.join(', ')}</td>}
                  <td className="number">{sale.given}</td>
                  <td className="number">{sale.returned || ''}</td>
                  <td>
                    {sale.customer ? (
                      <>
                        {sale.customer.name}
                        {sale.customer.phone && ` · ${sale.customer.phone}`}
                      </>
                    ) : (
                      none
                    )}
                  </td>
                  <td>
                    {sale.prescription === null ? (
                      none
                    ) : patientsShown ? (
                      <Link to={`/prescriptions/${sale.prescription.id}`}>{sale.prescription.number}</Link>
                    ) : (
                      sale.prescription.number
                    )}
                  </td>
                  {patientsShown && (
                    <td>
                      {sale.patient ? (
                        <>
                          <Link to={`/patients/${sale.patient.id}/dispensing`}>{sale.patient.fullName}</Link>
                          {sale.patient.phone && ` · ${sale.patient.phone}`}
                        </>
                      ) : (
                        none
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
