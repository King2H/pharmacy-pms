import type { Prescription } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { DetailList, Td, Th } from '../../components/ui/index.js';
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
    <div className="flex flex-col gap-3">
      <DetailList
        items={[
          {
            label: t('counter.rx.patient'),
            value: `${prescription.patient.fullName} (${prescription.patient.code})`,
          },
          {
            label: t('counter.rx.prescriber'),
            value: `${prescription.prescriber.fullName}${prescription.prescriber.licenceNumber ? ` (${prescription.prescriber.licenceNumber})` : ''}`,
          },
          {
            label: t('counter.rx.kind'),
            value: `${t(`prescriptions.kinds.${prescription.kind}`)}${prescription.serialNumber ? ` — ${prescription.serialNumber}` : ''}`,
          },
          { label: t('counter.rx.validUntil'), value: <DateText value={prescription.validUntil} /> },
        ]}
      />
      <AllergySummary
        record={prescription.patient.allergyRecord}
        earlierNotes={prescription.patient.earlierAllergyNotes}
      />
      <div className="relative overflow-x-auto rounded-lg border border-border bg-surface shadow-card">
        <table aria-label={t('counter.rx.items')} className="w-full border-collapse bg-surface text-data text-text">
          <thead>
            <tr>
              <Th numeric>#</Th>
              <Th>{t('counter.rx.medicine')}</Th>
              <Th numeric>{t('counter.rx.left')}</Th>
              <Th numeric>{t('counter.rx.onSale')}</Th>
            </tr>
          </thead>
          <tbody>
            {prescription.items.map((item) => (
              <tr key={item.id}>
                <Td numeric>{item.lineNo}</Td>
                <Th scope="row">
                  {item.product ? item.product.brandName : item.generic?.innName}
                  {[item.dose, item.frequency, item.duration].some(Boolean) && (
                    <span className="text-text-muted">
                      {' '}
                      {[item.dose, item.frequency, item.duration].filter(Boolean).join(', ')}
                    </span>
                  )}
                </Th>
                <Td numeric>{t('counter.baseUnits', { count: item.balance })}</Td>
                <Td numeric>{t('counter.baseUnits', { count: onSale(item.id) })}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
