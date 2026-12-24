import type { Prescription } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { AllergySummary } from '../patients/index.js';

/**
 * The prescription being dispensed at the counter (#112) or on a dispensing order (#113): who it is for, their
 * allergies first, and what is left on each item against what the sale or order gives of it (`onSale`, in base units).
 */
export function DispensingPanel({
  prescription,
  onSale,
}: {
  prescription: Prescription;
  onSale: (itemId: string) => number;
}) {
  const { t } = useTranslation();
  return (
    <div className="dispensing-panel">
      <dl className="details">
        <dt>{t('counter.rx.patient')}</dt>
        <dd>
          {prescription.patient.fullName} ({prescription.patient.code})
        </dd>
        <dt>{t('counter.rx.prescriber')}</dt>
        <dd>
          {prescription.prescriber.fullName}
          {prescription.prescriber.licenceNumber ? ` (${prescription.prescriber.licenceNumber})` : ''}
        </dd>
        <dt>{t('counter.rx.kind')}</dt>
        <dd>
          {t(`prescriptions.kinds.${prescription.kind}`)}
          {prescription.serialNumber ? ` — ${prescription.serialNumber}` : ''}
        </dd>
        <dt>{t('counter.rx.validUntil')}</dt>
        <dd>
          <DateText value={prescription.validUntil} />
        </dd>
      </dl>
      <AllergySummary
        record={prescription.patient.allergyRecord}
        earlierNotes={prescription.patient.earlierAllergyNotes}
      />
      <table aria-label={t('counter.rx.items')}>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">{t('counter.rx.medicine')}</th>
            <th scope="col">{t('counter.rx.left')}</th>
            <th scope="col">{t('counter.rx.onSale')}</th>
          </tr>
        </thead>
        <tbody>
          {prescription.items.map((item) => (
            <tr key={item.id}>
              <td>{item.lineNo}</td>
              <th scope="row">
                {item.product ? item.product.brandName : item.generic?.innName}
                {[item.dose, item.frequency, item.duration].some(Boolean) && (
                  <span className="muted">
                    {' '}
                    {[item.dose, item.frequency, item.duration].filter(Boolean).join(', ')}
                  </span>
                )}
              </th>
              <td>{t('counter.baseUnits', { count: item.balance })}</td>
              <td>{t('counter.baseUnits', { count: onSale(item.id) })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
