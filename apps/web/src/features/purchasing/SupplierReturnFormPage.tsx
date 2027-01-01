import {
  SUPPLIER_RETURN_REASONS,
  type CreateSupplierReturnBody,
  type QuarantineLot,
  type SupplierReturnReason,
} from '@pms/shared';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { Button, Checkbox, PageContainer, PageHeader, Textarea } from '../../components/ui/index.js';
import {
  fieldError,
  fieldHint,
  fieldLabel,
  fieldStack,
  formActions,
  formAlert,
  formGrid,
  formPanel,
  sectionHeading,
} from '../../components/ui/styles.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { lineIssues, linesOf, QuarantinePicker, validQuantity, type Picks } from '../inventory/index.js';
import { SupplierPicker, type PickedSupplier } from '../suppliers/index.js';
import { useCreateSupplierReturn, useReturnableStock } from './queries.js';

interface ReturnForm {
  supplier: PickedSupplier | null;
  reason: SupplierReturnReason | '';
  supplierReference: string;
  note: string;
  requestCredit: boolean;
}

/** `/supplier-returns/new`: send stock waiting in Quarantine back to the supplier it came from, asking for credit. */
export function SupplierReturnFormPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateSupplierReturn();
  const [picks, setPicks] = useState<Picks>({});
  const [sent, setSent] = useState<CreateSupplierReturnBody['lines']>([]);
  const form = useForm<ReturnForm>({
    defaultValues: { supplier: null, reason: '', supplierReference: '', note: '', requestCredit: true },
  });
  const { register, handleSubmit, formState, control } = form;
  const supplierId = useWatch({ control, name: 'supplier' })?.id ?? '';
  const returnable = useReturnableStock(supplierId);
  const lots: QuarantineLot[] = returnable.data?.lots ?? [];
  const lines = linesOf(lots, picks);
  const picksValid = lots.every((lot) => {
    const taken = picks[`${lot.lotId}|${lot.location.id}`];
    return taken === undefined || validQuantity(taken, lot.quantity);
  });

  const submit = handleSubmit(async (values) => {
    if (lines.length === 0 || !picksValid) return;
    setSent(lines);
    const saved = await create.mutateAsync({
      supplierId: (values.supplier as PickedSupplier).id,
      reason: values.reason as SupplierReturnReason,
      supplierReference: values.supplierReference,
      note: values.note,
      requestCredit: values.requestCredit,
      lines,
    });
    await navigate(`/supplier-returns/${saved.id}`);
  });

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/supplier-returns', label: t('supplierReturns.back') }}
          title={<span id="page-title">{t('supplierReturns.addTitle')}</span>}
          description={t('supplierReturns.postedAtOnce')}
        />
        <form noValidate onSubmit={(event) => void submit(event).catch(() => undefined)}>
          {create.error !== null && (
            <p role="alert" className={formAlert}>
              {errorMessage(t, create.error)}
            </p>
          )}
          <div className={`${formPanel} flex max-w-3xl flex-col gap-4`}>
            <Controller
              control={control}
              name="supplier"
              rules={{ required: true }}
              render={({ field }) => (
                <SupplierPicker
                  label={t('supplierReturns.supplier')}
                  value={field.value}
                  onChange={(supplier) => {
                    field.onChange(supplier);
                    setPicks({});
                  }}
                  onBlur={field.onBlur}
                  inputRef={field.ref}
                  error={
                    formState.errors.supplier ? t('errors.required') : fieldIssue(create.error, 'supplierId')?.message
                  }
                />
              )}
            />
            <div className={formGrid}>
              <SelectField
                label={t('supplierReturns.reason')}
                error={formState.errors.reason ? t('errors.required') : undefined}
                {...register('reason', { required: true })}
              >
                <option value="">…</option>
                {SUPPLIER_RETURN_REASONS.map((reason) => (
                  <option key={reason} value={reason}>
                    {t(`supplierReturns.reasons.${reason}`)}
                  </option>
                ))}
              </SelectField>
              <FormField
                label={t('supplierReturns.supplierReference')}
                maxLength={40}
                {...register('supplierReference')}
              />
            </div>
            <div className={fieldStack}>
              <label htmlFor="return-note" className={fieldLabel}>
                {t('supplierReturns.note')}
              </label>
              <Textarea id="return-note" rows={2} maxLength={1000} {...register('note')} />
            </div>
            <div className="flex flex-col gap-1">
              <Checkbox label={t('supplierReturns.requestCredit')} {...register('requestCredit')} />
              <p className={fieldHint}>{t('supplierReturns.requestCreditHint')}</p>
            </div>
          </div>

          <h2 id="lots-title" className={sectionHeading}>
            {t('supplierReturns.linesTitle')}
          </h2>
          {supplierId === '' ? (
            <p className="mt-0 mb-4 text-body text-text-muted">{t('supplierReturns.supplierFirst')}</p>
          ) : (
            <QueryState query={returnable}>
              {() => (
                <QuarantinePicker
                  lots={lots}
                  picks={picks}
                  onChange={setPicks}
                  issues={lineIssues(create.error, sent)}
                  labelledBy="lots-title"
                />
              )}
            </QueryState>
          )}
          {formState.isSubmitted && lines.length === 0 && (
            <p className={`${fieldError} mt-2`}>{t('supplierReturns.chooseLots')}</p>
          )}
          <div className={formActions}>
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {t('supplierReturns.post')}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
  );
}
