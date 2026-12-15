import type { Prescription } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { baseQuantity, type CartLine, type LineDispensing } from './cart.js';

/**
 * The prescription being dispensed at the counter (#112): who it is for, their allergies first, and what is left on
 * each item against what this sale gives of it.
 */
export function DispensingPanel({
  prescription,
  lines,
  links,
}: {
  prescription: Prescription;
  lines: readonly CartLine[];
  links: readonly LineDispensing[];
}) {
  const { t } = useTranslation();
  const onSale = (itemId: string) =>
    lines.reduce((sum, line, index) => (links[index]?.item?.id === itemId ? sum + baseQuantity(line) : sum), 0);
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
      {prescription.patient.allergies && (
        <p className="notice" role="note">
          <strong>{t('counter.rx.allergies')}</strong> {prescription.patient.allergies}
        </p>
      )}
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
