import type { DispensingRecord } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { Button } from '../../components/ui/index.js';
import type { SheetData } from '../../lib/xlsx.js';

/** Dispensings as a sheet (#140): one row a sale, its medicines in one cell. */
export function dispensingSheet(
  t: TFunction,
  name: string,
  entries: readonly DispensingRecord[],
  showPatient: boolean,
): SheetData {
  return {
    name,
    rows: [
      [
        t('registers.date'),
        t('registers.sale'),
        t('registers.voided'),
        t('registers.prescriptionColumn'),
        t('registers.kind'),
        t('registers.serial'),
        ...(showPatient ? [t('registers.patientColumn'), t('registers.patientCode')] : []),
        t('registers.prescriberColumn'),
        t('registers.licence'),
        t('registers.medicines'),
        t('registers.verifiedByColumn'),
      ],
      ...entries.map((entry) => [
        entry.businessDate,
        entry.sale.number,
        entry.voided ? t('registers.voided') : '',
        entry.prescription.number,
        t(`prescriptions.kinds.${entry.prescription.kind}`),
        entry.prescription.serialNumber ?? '',
        ...(showPatient
          ? entry.patient
            ? [entry.patient.fullName, entry.patient.code]
            : [t('registers.patientHidden'), '']
          : []),
        entry.prescriber.fullName,
        entry.prescriber.licenceNumber ?? '',
        entry.lines
          .map((line) => t('registers.medicine', { name: line.product.brandName, quantity: line.baseQuantity }))
          .join('; '),
        entry.verifiedBy.name,
      ]),
    ],
    widths: [11, 14, 8, 14, 12, 14, ...(showPatient ? [22, 12] : []), 22, 12, 40, 18],
  };
}

/** Dispensings of prescriptions, newest first: the prescription register, or one patient's history. */
export function DispensingTable({
  entries,
  showPatient,
  labelledBy,
}: {
  entries: DispensingRecord[];
  showPatient: boolean;
  labelledBy: string;
}) {
  const { t } = useTranslation();
  return (
    <table aria-labelledby={labelledBy}>
      <thead>
        <tr>
          <th scope="col">{t('registers.date')}</th>
          <th scope="col">{t('registers.sale')}</th>
          <th scope="col">{t('registers.prescriptionColumn')}</th>
          {showPatient && <th scope="col">{t('registers.patientColumn')}</th>}
          <th scope="col">{t('registers.prescriberColumn')}</th>
          <th scope="col">{t('registers.medicines')}</th>
          <th scope="col">{t('registers.verifiedByColumn')}</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr key={entry.sale.id}>
            <td>
              <DateText value={entry.businessDate} />
            </td>
            <td>
              <code>
                <Link to={`/sales/${entry.sale.id}/receipt`}>{entry.sale.number}</Link>
              </code>
              {entry.voided && <span className="badge urgent"> {t('registers.voided')}</span>}
            </td>
            <td>
              <Link to={`/prescriptions/${entry.prescription.id}`}>{entry.prescription.number}</Link> ·{' '}
              {t(`prescriptions.kinds.${entry.prescription.kind}`)}
              {entry.prescription.serialNumber && (
                <>
                  {' '}
                  · <code>{entry.prescription.serialNumber}</code>
                </>
              )}
            </td>
            {showPatient && (
              <td>
                {entry.patient ? (
                  <>
                    {entry.patient.fullName} <code>{entry.patient.code}</code>
                  </>
                ) : (
                  t('registers.patientHidden')
                )}
              </td>
            )}
            <td>
              {entry.prescriber.fullName}
              {entry.prescriber.licenceNumber && (
                <>
                  {' '}
                  <code>{entry.prescriber.licenceNumber}</code>
                </>
              )}
            </td>
            <td>
              <ul className="plain">
                {entry.lines.map((line) => (
                  <li key={`${line.product.id}-${line.itemLineNo}`}>
                    {t('registers.medicine', { name: line.product.brandName, quantity: line.baseQuantity })}
                    {line.product.productClass === 'controlled' && ` · ${t('products.classes.controlled')}`}
                  </li>
                ))}
              </ul>
            </td>
            <td>{entry.verifiedBy.name}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Previous and next page of a register read a page at a time. */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <>
      <p role="status">{t('registers.showing', { first, last, total })}</p>
      {total > pageSize && (
        <nav className="mb-4 flex flex-wrap items-center gap-2 print:hidden" aria-label={t('products.pages')}>
          <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>
            {t('products.previous')}
          </Button>
          <Button disabled={last >= total} onClick={() => onPage(page + 1)}>
            {t('products.next')}
          </Button>
        </nav>
      )}
    </>
  );
}
