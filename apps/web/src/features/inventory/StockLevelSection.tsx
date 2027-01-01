import { MAX_QUANTITY, type StockLevel } from '@pms/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, DetailList, EmptyState } from '../../components/ui/index.js';
import { fieldHint, formAlert, formPanel, sectionHeading } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useSetStockLevel, useStockLevel } from './queries.js';

type Form = { minStock: string; reorderLevel: string; reorderQty: string };

const whole = (value: string) => /^\d+$/.test(value) && Number(value) <= MAX_QUANTITY;

/** Minimum stock and reorder level at the signed-in branch (#40, FR-PRD-6), counted in the base unit. */
export function StockLevelSection({
  productId,
  baseUnit,
  canManage,
}: {
  productId: string;
  baseUnit: string | null;
  canManage: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { branch } = useSignedIn();
  const level = useStockLevel(productId);
  const branchName = i18n.language === 'am' ? branch.nameAm : branch.nameEn;
  return (
    <section aria-labelledby="stock-level-title">
      <h2 id="stock-level-title" className={sectionHeading}>
        {t('stockLevel.title', { branch: branchName })}
      </h2>
      <QueryState query={level}>
        {({ level: current }) =>
          canManage ? (
            <StockLevelForm productId={productId} current={current} baseUnit={baseUnit} />
          ) : current === null ? (
            <EmptyState message={t('stockLevel.notSet')} />
          ) : (
            <DetailList
              items={(['minStock', 'reorderLevel', 'reorderQty'] as const).map((field) => ({
                label: t(`stockLevel.${field}`),
                value: current[field] === null ? t('common.none') : `${current[field]} ${baseUnit ?? ''}`.trim(),
              }))}
            />
          )
        }
      </QueryState>
    </section>
  );
}

function StockLevelForm({
  productId,
  current,
  baseUnit,
}: {
  productId: string;
  current: StockLevel | null;
  baseUnit: string | null;
}) {
  const { t } = useTranslation();
  const save = useSetStockLevel(productId);
  const { register, handleSubmit, formState, getValues } = useForm<Form>({
    values: {
      minStock: current ? String(current.minStock) : '',
      reorderLevel: current ? String(current.reorderLevel) : '',
      reorderQty: current?.reorderQty ? String(current.reorderQty) : '',
    },
  });
  const hint = t('stockLevel.inBaseUnits', { unit: baseUnit ?? t('stockLevel.baseUnit') });
  return (
    <form
      className={`${formPanel} flex max-w-xl flex-col gap-4`}
      noValidate
      aria-labelledby="stock-level-title"
      onSubmit={handleSubmit((form) =>
        save.mutate({
          minStock: Number(form.minStock),
          reorderLevel: Number(form.reorderLevel),
          reorderQty: form.reorderQty.trim() === '' ? null : Number(form.reorderQty),
        }),
      )}
    >
      {baseUnit === null && <p className={fieldHint}>{t('stockLevel.addBaseFirst')}</p>}
      {save.error && !fieldIssue(save.error, 'reorderLevel') && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, save.error)}
        </p>
      )}
      <FormField
        label={t('stockLevel.minStock')}
        hint={hint}
        inputMode="numeric"
        error={formState.errors.minStock && t('stockLevel.wholeNumber')}
        {...register('minStock', { validate: whole })}
      />
      <FormField
        label={t('stockLevel.reorderLevel')}
        hint={t('stockLevel.reorderLevelHint')}
        inputMode="numeric"
        error={
          formState.errors.reorderLevel
            ? formState.errors.reorderLevel.type === 'atLeastMin'
              ? t('stockLevel.belowMin')
              : t('stockLevel.wholeNumber')
            : fieldIssue(save.error, 'reorderLevel')?.message
        }
        {...register('reorderLevel', {
          validate: {
            whole,
            atLeastMin: (value) => !whole(getValues('minStock')) || Number(value) >= Number(getValues('minStock')),
          },
        })}
      />
      <FormField
        label={t('stockLevel.reorderQty')}
        hint={t('stockLevel.reorderQtyHint')}
        inputMode="numeric"
        error={formState.errors.reorderQty && t('stockLevel.positive')}
        {...register('reorderQty', { validate: (value) => value.trim() === '' || (whole(value) && Number(value) > 0) })}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {t('common.save')}
        </Button>
        {save.isSuccess && (
          <span role="status" className="text-body text-text">
            {t('stockLevel.saved')}
          </span>
        )}
      </div>
    </form>
  );
}
