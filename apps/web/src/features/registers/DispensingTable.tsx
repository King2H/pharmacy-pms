import type { DispensingRecord } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { DocumentTable, DocumentTd, DocumentTh, documentText, plainList } from '../../components/PrintedDocument.js';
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

/** A voided sale: a danger badge on screen, the pill it has always printed as on paper. */
const voidedBadge =
  'ml-2 inline-flex items-center rounded-sm border border-solid border-danger bg-danger-subtle px-2 py-0.5 text-small font-medium whitespace-nowrap text-danger print:ml-0 print:inline-block print:rounded-full print:border-0 print:bg-[#fde7e5] print:px-[0.45rem] print:py-[0.05rem] print:text-[0.8rem] print:leading-[1.5] print:font-normal';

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
    <DocumentTable labelledBy={labelledBy}>
      <thead>
        <tr>
          <DocumentTh>{t('registers.date')}</DocumentTh>
          <DocumentTh>{t('registers.sale')}</DocumentTh>
          <DocumentTh>{t('registers.prescriptionColumn')}</DocumentTh>
          {showPatient && <DocumentTh>{t('registers.patientColumn')}</DocumentTh>}
          <DocumentTh>{t('registers.prescriberColumn')}</DocumentTh>
          <DocumentTh>{t('registers.medicines')}</DocumentTh>
          <DocumentTh>{t('registers.verifiedByColumn')}</DocumentTh>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr key={entry.sale.id}>
            <DocumentTd>
              <DateText value={entry.businessDate} />
            </DocumentTd>
            <DocumentTd>
              <code>
                <Link to={`/sales/${entry.sale.id}/receipt`}>{entry.sale.number}</Link>
              </code>
              {entry.voided && <span className={voidedBadge}> {t('registers.voided')}</span>}
            </DocumentTd>
            <DocumentTd>
              <Link to={`/prescriptions/${entry.prescription.id}`}>{entry.prescription.number}</Link> ·{' '}
              {t(`prescriptions.kinds.${entry.prescription.kind}`)}
              {entry.prescription.serialNumber && (
                <>
                  {' '}
                  · <code>{entry.prescription.serialNumber}</code>
                </>
              )}
            </DocumentTd>
            {showPatient && (
              <DocumentTd>
                {entry.patient ? (
                  <>
                    {entry.patient.fullName} <code>{entry.patient.code}</code>
                  </>
                ) : (
                  t('registers.patientHidden')
                )}
              </DocumentTd>
            )}
            <DocumentTd>
              {entry.prescriber.fullName}
              {entry.prescriber.licenceNumber && (
                <>
                  {' '}
                  <code>{entry.prescriber.licenceNumber}</code>
                </>
              )}
            </DocumentTd>
            <DocumentTd>
              <ul className={plainList}>
                {entry.lines.map((line) => (
                  <li key={`${line.product.id}-${line.itemLineNo}`}>
                    {t('registers.medicine', { name: line.product.brandName, quantity: line.baseQuantity })}
                    {line.product.productClass === 'controlled' && ` · ${t('products.classes.controlled')}`}
                  </li>
                ))}
              </ul>
            </DocumentTd>
            <DocumentTd>{entry.verifiedBy.name}</DocumentTd>
          </tr>
        ))}
      </tbody>
    </DocumentTable>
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
      <p role="status" className={documentText}>
        {t('registers.showing', { first, last, total })}
      </p>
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
