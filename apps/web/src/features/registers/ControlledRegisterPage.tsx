import { formatExpiry, type ControlledRegister, type ControlledRegisterEntry } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import {
  DocumentDetails,
  DocumentHeader,
  DocumentTable,
  DocumentTd,
  DocumentTh,
  documentHeading,
  documentQuiet,
  documentText,
} from '../../components/PrintedDocument.js';
import { PageContainer } from '../../components/ui/index.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import { ReportPeriodFields } from '../../components/ReportPeriod.js';
import type { SheetData } from '../../lib/xlsx.js';
import { ProductChoicePicker, type ChosenProduct } from '../catalogue/index.js';
import { useRegisterFilters, useRegisterPeriod } from './period.js';
import { useControlledRegister } from './queries.js';

/** Where a ledger document opens, by its type. */
const DOCUMENT_PAGES: Record<string, (id: string) => string> = {
  OPN: () => '/opening-stock',
  GRN: (id) => `/goods-receipts/${id}`,
  SAL: (id) => `/sales/${id}/receipt`,
  VOD: (id) => `/sales/${id}/receipt`,
  ADJ: (id) => `/stock-adjustments/${id}`,
  CNT: (id) => `/stock-counts/${id}`,
  DSP: (id) => `/disposals/${id}`,
  SUR: (id) => `/supplier-returns/${id}`,
};

/** The register as a sheet (#140): each product's opening balance, its entries, and its closing balance. */
export function controlledSheet(t: TFunction, register: ControlledRegister): SheetData {
  const rows: string[][] = [
    [
      t('registers.product'),
      t('registers.code'),
      t('registers.date'),
      t('registers.entry'),
      t('registers.document'),
      t('registers.batch'),
      t('registers.expiry'),
      t('registers.in'),
      t('registers.out'),
      t('registers.balance'),
      t('registers.batchBalanceColumn'),
      t('registers.patientColumn'),
      t('registers.patientCode'),
      t('registers.idDocument'),
      t('registers.prescriptionColumn'),
      t('registers.serial'),
      t('registers.prescriberColumn'),
      t('registers.licence'),
      t('registers.verifiedByColumn'),
      t('registers.partyOrReason'),
      t('registers.by'),
    ],
  ];
  const blank = (n: number) => Array.from({ length: n }, () => '');
  for (const { product, opening, closing, entries } of register.products) {
    const name = [product.brandName, product.strength].filter(Boolean).join(' ');
    rows.push([
      name,
      product.internalCode,
      register.from,
      t('registers.opening'),
      ...blank(5),
      String(opening),
      ...blank(11),
    ]);
    for (const entry of entries) {
      const { dispensing } = entry;
      rows.push([
        name,
        product.internalCode,
        entry.businessDate,
        t(`registers.kinds.${entry.kind}`),
        entry.document.number ?? entry.document.type,
        entry.batch.batchNo,
        formatExpiry({ date: entry.batch.expiryDate, precision: entry.batch.expiryPrecision }),
        String(entry.quantityIn),
        String(entry.quantityOut),
        String(entry.balance),
        String(entry.batchBalance),
        dispensing ? (dispensing.patient?.fullName ?? t('registers.patientHidden')) : '',
        dispensing?.patient?.code ?? '',
        dispensing?.patient?.idNumber
          ? [
              dispensing.patient.idType && t(`patients.idTypes.${dispensing.patient.idType}`),
              dispensing.patient.idNumber,
            ]
              .filter(Boolean)
              .join(' ')
          : '',
        dispensing?.prescription.number ?? '',
        dispensing?.prescription.serialNumber ?? '',
        dispensing?.prescriber.fullName ?? '',
        dispensing?.prescriber.licenceNumber ?? '',
        dispensing?.verifiedBy.name ?? '',
        [entry.party, entry.reason].filter(Boolean).join(' · '),
        entry.by ?? '',
      ]);
    }
    rows.push([
      name,
      product.internalCode,
      register.to,
      t('registers.closing'),
      ...blank(5),
      String(closing),
      ...blank(11),
    ]);
  }
  return {
    name: t('registers.controlledSheet'),
    rows,
    numberColumns: [7, 8, 9, 10],
    widths: [24, 10, 11, 16, 14, 12, 10, 8, 8, 9, 9, 22, 12, 18, 14, 14, 22, 12, 18, 24, 18],
  };
}

/**
 * `/controlled-register` (#114, FR-RX-5, R4): the controlled drug register of the signed-in branch, read from the
 * stock ledger. Each controlled product has a page: its balance at the start of the period, every receipt and issue
 * with its running balance, and for a dispensing the patient, prescriber and prescription serial number. It ends at
 * what the branch holds, as it is the ledger itself. Filtered by the shared period choice (#140) and product, printed
 * on A4 and exported.
 */
export function ControlledRegisterPage() {
  const { t } = useTranslation();
  const { values, set } = useRegisterFilters(['from', 'to', 'productId'] as const);
  const { period, from, to } = useRegisterPeriod(values, set);
  const [picked, setPicked] = useState<ChosenProduct | null>(null);
  const register = useControlledRegister({ from, to, productId: values.productId });
  const shown = register.data?.products.find((page) => page.product.id === values.productId)?.product;
  const product = picked ?? (values.productId && shown ? { ...shown, productClass: 'controlled' as const } : null);
  return (
    <PageContainer>
      <article className="printed-document" aria-labelledby="page-title">
        <ReportPeriodFields period={period} branchCode="" scopes={false}>
          <ProductChoicePicker
            label={t('registers.product')}
            productClass="controlled"
            value={product}
            onChange={(chosen) => {
              setPicked(chosen);
              set({ productId: chosen?.id ?? null });
            }}
          />
        </ReportPeriodFields>
        <QueryState query={register}>{(read) => <RegisterView register={read} />}</QueryState>
      </article>
    </PageContainer>
  );
}

function RegisterView({ register }: { register: ControlledRegister }) {
  const { t } = useTranslation();
  return (
    <>
      <DocumentHeader id="page-title" title={t('registers.controlledTitle')} />
      <ReportActions
        file={`controlled-register-${register.from}-${register.to}`}
        sheet={() => controlledSheet(t, register)}
      />
      <p className={documentText}>
        {t('registers.period')} <DateText value={register.from} /> – <DateText value={register.to} />
      </p>
      {register.products.length === 0 && <p className={documentQuiet}>{t('registers.noControlled')}</p>}
      {register.products.map(({ product, opening, received, issued, closing, entries }, index) => (
        // Each product prints on pages of its own (#114).
        <section
          key={product.id}
          className={index > 0 ? 'print:break-before-page' : undefined}
          aria-labelledby={`register-${product.id}`}
        >
          <h2 id={`register-${product.id}`} className={documentHeading}>
            {product.brandName}
            {product.strength && ` ${product.strength}`} <code>{product.internalCode}</code>
            {product.controlledSchedule && ` · ${t(`products.schedules.${product.controlledSchedule}`)}`}
          </h2>
          <DocumentDetails
            items={[
              { label: t('registers.opening'), value: opening },
              { label: t('registers.received'), value: received },
              { label: t('registers.issued'), value: issued },
              { label: t('registers.closing'), value: closing },
            ]}
          />
          {entries.length === 0 ? (
            <p className={documentQuiet}>{t('registers.noMovement')}</p>
          ) : (
            <DocumentTable labelledBy={`register-${product.id}`} inRegion>
              <thead>
                <tr>
                  <DocumentTh>{t('registers.date')}</DocumentTh>
                  <DocumentTh>{t('registers.document')}</DocumentTh>
                  <DocumentTh>{t('registers.batch')}</DocumentTh>
                  <DocumentTh numeric>{t('registers.in')}</DocumentTh>
                  <DocumentTh numeric>{t('registers.out')}</DocumentTh>
                  <DocumentTh numeric>{t('registers.balance')}</DocumentTh>
                  <DocumentTh>{t('registers.details')}</DocumentTh>
                  <DocumentTh>{t('registers.by')}</DocumentTh>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <EntryRow key={`${entry.document.type}-${entry.document.id}-${entry.batch.id}`} entry={entry} />
                ))}
              </tbody>
            </DocumentTable>
          )}
        </section>
      ))}
      <p className={documentQuiet}>{t('registers.fromLedger')}</p>
    </>
  );
}

function EntryRow({ entry }: { entry: ControlledRegisterEntry }) {
  const { t } = useTranslation();
  const page = DOCUMENT_PAGES[entry.document.type];
  const label = entry.document.number ?? entry.document.type;
  const { dispensing } = entry;
  return (
    <tr>
      <DocumentTd>
        <DateText value={entry.businessDate} />
      </DocumentTd>
      <DocumentTd>
        {t(`registers.kinds.${entry.kind}`)}{' '}
        <code>{page ? <Link to={page(entry.document.id)}>{label}</Link> : label}</code>
      </DocumentTd>
      <DocumentTd>
        {entry.batch.batchNo} · {formatExpiry({ date: entry.batch.expiryDate, precision: entry.batch.expiryPrecision })}
        <span className="text-text-muted"> ({t('registers.batchBalance', { balance: entry.batchBalance })})</span>
      </DocumentTd>
      <DocumentTd numeric>{entry.quantityIn || ''}</DocumentTd>
      <DocumentTd numeric>{entry.quantityOut || ''}</DocumentTd>
      <DocumentTd numeric>{entry.balance}</DocumentTd>
      <DocumentTd>
        {dispensing ? (
          <>
            {dispensing.patient
              ? t('registers.patient', {
                  name: dispensing.patient.fullName,
                  code: dispensing.patient.code,
                })
              : t('registers.patientHidden')}
            {dispensing.patient?.idNumber &&
              ` · ${dispensing.patient.idType ? t(`patients.idTypes.${dispensing.patient.idType}`) : ''} ${dispensing.patient.idNumber}`}
            <br />
            {t('registers.prescription', {
              number: dispensing.prescription.number,
              serial: dispensing.prescription.serialNumber ?? t('common.none'),
            })}
            <br />
            {t('registers.prescriber', {
              name: dispensing.prescriber.fullName,
              licence: dispensing.prescriber.licenceNumber ?? t('common.none'),
            })}
            <br />
            {t('registers.verifiedBy', { name: dispensing.verifiedBy.name })}
            {entry.party && ` · ${entry.party}`}
          </>
        ) : (
          [entry.party, entry.reason].filter(Boolean).join(' · ')
        )}
        {dispensing && entry.reason && (
          <>
            <br />
            {entry.reason}
          </>
        )}
      </DocumentTd>
      <DocumentTd>{entry.by ?? t('common.none')}</DocumentTd>
    </tr>
  );
}
