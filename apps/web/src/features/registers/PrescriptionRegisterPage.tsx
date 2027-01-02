import { PRESCRIPTION_KINDS, type PrescriptionKind } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { DocumentHeader, documentText } from '../../components/PrintedDocument.js';
import { PageContainer, Pager } from '../../components/ui/index.js';
import { QueryState } from '../../components/QueryState.js';
import { allPages, ReportActions } from '../../components/ReportActions.js';
import { ReportPeriodFields } from '../../components/ReportPeriod.js';
import { SelectField } from '../../components/SelectField.js';
import { ProductChoicePicker, type ChosenProduct } from '../catalogue/index.js';
import { registersApi } from './api.js';
import { dispensingSheet, DispensingTable } from './DispensingTable.js';
import { useRegisterFilters, useRegisterPeriod } from './period.js';
import { usePrescriptionRegister } from './queries.js';

/**
 * `/prescription-register` (#114, FR-RPT-7): every sale of the signed-in branch that dispensed a prescription, newest
 * first, with its prescriber, the medicines given and who verified it; a voided one stays, marked. Filtered by
 * the shared period choice (#140), kind and product, printed on A4 and exported (every page).
 */
export function PrescriptionRegisterPage() {
  const { t } = useTranslation();
  const { values, set, page, pageSize } = useRegisterFilters(['from', 'to', 'kind', 'productId'] as const, 100);
  const [product, setProduct] = useState<ChosenProduct | null>(null);
  const { period, from, to } = useRegisterPeriod(values, set);
  const kind = PRESCRIPTION_KINDS.find((k) => k === values.kind);
  const filter = { from, to, kind, productId: values.productId };
  const register = usePrescriptionRegister({ ...filter, page, pageSize });
  const sheet = async () =>
    dispensingSheet(
      t,
      t('registers.prescriptionSheet'),
      await allPages(async (next) => {
        const read = await registersApi.prescriptions({ ...filter, page: next, pageSize: 200 });
        return { items: read.entries, total: read.total };
      }),
      true,
    );
  return (
    <PageContainer>
      <article aria-labelledby="page-title">
        <ReportPeriodFields period={period} branchCode="" scopes={false}>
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
        </ReportPeriodFields>
        <QueryState query={register}>
          {(read) => (
            <>
              <DocumentHeader id="page-title" title={t('registers.prescriptionTitle')} />
              <ReportActions
                file={`prescription-register-${read.from ?? ''}-${read.to ?? ''}`}
                sheet={sheet}
                disabled={read.total === 0}
              />
              {read.from && read.to && (
                <p className={documentText}>
                  {t('registers.period')} <DateText value={read.from} /> – <DateText value={read.to} />
                </p>
              )}
              <Pager
                page={page}
                pageSize={pageSize}
                total={read.total}
                onPage={(next) => set({ page: String(next) })}
                onPageSize={(size) => set({ size: String(size) })}
              />
              {read.entries.length > 0 && (
                <DispensingTable entries={read.entries} showPatient labelledBy="page-title" />
              )}
            </>
          )}
        </QueryState>
      </article>
    </PageContainer>
  );
}
