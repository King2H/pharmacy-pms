import { formatExpiry, type ControlledRegister, type ControlledRegisterEntry } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ProductChoicePicker, type ChosenProduct } from '../catalogue/index.js';
import { useRegisterFilters } from './period.js';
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

/**
 * `/controlled-register` (#114, FR-RX-5, R4): the controlled drug register of the signed-in branch, read from the
 * stock ledger. Each controlled product has a page: its balance at the start of the period, every receipt and issue
 * with its running balance, and for a dispensing the patient, prescriber and prescription serial number. It ends at
 * what the branch holds, as it is the ledger itself. Filtered by period and product, printed on A4.
 */
export function ControlledRegisterPage() {
  const { t } = useTranslation();
  const { values, set } = useRegisterFilters(['from', 'to', 'productId'] as const);
  const [picked, setPicked] = useState<ChosenProduct | null>(null);
  const register = useControlledRegister(values);
  const shown = register.data?.products.find((page) => page.product.id === values.productId)?.product;
  const product = picked ?? (values.productId && shown ? { ...shown, productClass: 'controlled' as const } : null);
  return (
    <article className="printed-document" aria-labelledby="page-title">
      <div className="filters no-print" role="search" aria-label={t('registers.filters')}>
        <DateField label={t('registers.from')} value={values.from ?? null} onChange={(from) => set({ from })} />
        <DateField label={t('registers.to')} value={values.to ?? null} onChange={(to) => set({ to })} />
        <ProductChoicePicker
          label={t('registers.product')}
          productClass="controlled"
          value={product}
          onChange={(chosen) => {
            setPicked(chosen);
            set({ productId: chosen?.id ?? null });
          }}
        />
      </div>
      <QueryState query={register}>{(read) => <RegisterView register={read} />}</QueryState>
    </article>
  );
}

function RegisterView({ register }: { register: ControlledRegister }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="page-head">
        <h1 id="page-title">{t('registers.controlledTitle')}</h1>
        <button type="button" className="no-print" onClick={() => window.print()}>
          {t('registers.print')}
        </button>
      </div>
      <p>
        {t('registers.period')} <DateText value={register.from} /> – <DateText value={register.to} />
      </p>
      {register.products.length === 0 && <p className="muted">{t('registers.noControlled')}</p>}
      {register.products.map(({ product, opening, received, issued, closing, entries }) => (
        <section key={product.id} className="register-page" aria-labelledby={`register-${product.id}`}>
          <h2 id={`register-${product.id}`}>
            {product.brandName}
            {product.strength && ` ${product.strength}`} <code>{product.internalCode}</code>
            {product.controlledSchedule && ` · ${t(`products.schedules.${product.controlledSchedule}`)}`}
          </h2>
          <dl className="details">
            <div>
              <dt>{t('registers.opening')}</dt>
              <dd>{opening}</dd>
            </div>
            <div>
              <dt>{t('registers.received')}</dt>
              <dd>{received}</dd>
            </div>
            <div>
              <dt>{t('registers.issued')}</dt>
              <dd>{issued}</dd>
            </div>
            <div>
              <dt>{t('registers.closing')}</dt>
              <dd>{closing}</dd>
            </div>
          </dl>
          {entries.length === 0 ? (
            <p className="muted">{t('registers.noMovement')}</p>
          ) : (
            <table aria-labelledby={`register-${product.id}`}>
              <thead>
                <tr>
                  <th scope="col">{t('registers.date')}</th>
                  <th scope="col">{t('registers.document')}</th>
                  <th scope="col">{t('registers.batch')}</th>
                  <th scope="col" className="number">
                    {t('registers.in')}
                  </th>
                  <th scope="col" className="number">
                    {t('registers.out')}
                  </th>
                  <th scope="col" className="number">
                    {t('registers.balance')}
                  </th>
                  <th scope="col">{t('registers.details')}</th>
                  <th scope="col">{t('registers.by')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <EntryRow key={`${entry.document.type}-${entry.document.id}-${entry.batch.id}`} entry={entry} />
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
      <p className="muted">{t('registers.fromLedger')}</p>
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
      <td>
        <DateText value={entry.businessDate} />
      </td>
      <td>
        {t(`registers.kinds.${entry.kind}`)}{' '}
        <code>{page ? <Link to={page(entry.document.id)}>{label}</Link> : label}</code>
      </td>
      <td>
        {entry.batch.batchNo} · {formatExpiry({ date: entry.batch.expiryDate, precision: entry.batch.expiryPrecision })}
        <span className="muted"> ({t('registers.batchBalance', { balance: entry.batchBalance })})</span>
      </td>
      <td className="number">{entry.quantityIn || ''}</td>
      <td className="number">{entry.quantityOut || ''}</td>
      <td className="number">{entry.balance}</td>
      <td>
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
      </td>
      <td>{entry.by ?? t('common.none')}</td>
    </tr>
  );
}
