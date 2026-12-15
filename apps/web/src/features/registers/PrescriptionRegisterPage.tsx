import { PRESCRIPTION_KINDS, type PrescriptionKind } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ProductChoicePicker, type ChosenProduct } from '../catalogue/index.js';
import { DispensingTable, Pager } from './DispensingTable.js';
import { useRegisterFilters } from './period.js';
import { usePrescriptionRegister } from './queries.js';

const PAGE_SIZE = 100;

/**
 * `/prescription-register` (#114, FR-RPT-7): every sale of the signed-in branch that dispensed a prescription, newest
 * first, with its prescriber, the medicines given and who verified it; a voided one stays, marked. Filtered by
 * period, kind and product, printed on A4.
 */
export function PrescriptionRegisterPage() {
  const { t } = useTranslation();
  const { values, set, page } = useRegisterFilters(['from', 'to', 'kind', 'productId'] as const);
  const [product, setProduct] = useState<ChosenProduct | null>(null);
  const kind = PRESCRIPTION_KINDS.find((k) => k === values.kind);
  const register = usePrescriptionRegister({ ...values, kind, page, pageSize: PAGE_SIZE });
  return (
    <article className="printed-document" aria-labelledby="page-title">
      <div className="filters no-print" role="search" aria-label={t('registers.filters')}>
        <DateField label={t('registers.from')} value={values.from ?? null} onChange={(from) => set({ from })} />
        <DateField label={t('registers.to')} value={values.to ?? null} onChange={(to) => set({ to })} />
        <SelectField
          label={t('registers.kind')}
          value={kind ?? ''}
          onChange={(event) => set({ kind: (event.target.value as PrescriptionKind | '') || null })}
        >
          <option value="">{t('registers.allKinds')}</option>
          {PRESCRIPTION_KINDS.map((option) => (
            <option key={option} value={option}>
              {t(`prescriptions.kinds.${option}`)}
            </option>
          ))}
        </SelectField>
        <ProductChoicePicker
          label={t('registers.product')}
          value={values.productId ? product : null}
          onChange={(chosen) => {
            setProduct(chosen);
            set({ productId: chosen?.id ?? null });
          }}
        />
      </div>
      <QueryState query={register}>
        {(read) => (
          <>
            <div className="page-head">
              <h1 id="page-title">{t('registers.prescriptionTitle')}</h1>
              <button type="button" className="no-print" onClick={() => window.print()}>
                {t('registers.print')}
              </button>
            </div>
            {read.from && read.to && (
              <p>
                {t('registers.period')} <DateText value={read.from} /> – <DateText value={read.to} />
              </p>
            )}
            <Pager page={page} pageSize={PAGE_SIZE} total={read.total} onPage={(next) => set({ page: String(next) })} />
            {read.entries.length > 0 && <DispensingTable entries={read.entries} showPatient labelledBy="page-title" />}
          </>
        )}
      </QueryState>
    </article>
  );
}
