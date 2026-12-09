import { MAX_QUANTITY, type StockLevel } from '@pms/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/queries.js';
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
      <h2 id="stock-level-title">{t('stockLevel.title', { branch: branchName })}</h2>
      <QueryState query={level}>
        {({ level: current }) =>
          canManage ? (
            <StockLevelForm productId={productId} current={current} baseUnit={baseUnit} />
          ) : current === null ? (
            <p className="muted">{t('stockLevel.notSet')}</p>
          ) : (
            <dl className="details">
              {(['minStock', 'reorderLevel', 'reorderQty'] as const).map((field) => (
                <div key={field}>
                  <dt>{t(`stockLevel.${field}`)}</dt>
                  <dd>{current[field] === null ? t('common.none') : `${current[field]} ${baseUnit ?? ''}`.trim()}</dd>
                </div>
              ))}
            </dl>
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
      className="panel"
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
      {baseUnit === null && <p className="field-hint">{t('stockLevel.addBaseFirst')}</p>}
      {save.error && !fieldIssue(save.error, 'reorderLevel') && (
        <p role="alert" className="form-error">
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
      <button type="submit" className="primary" disabled={save.isPending}>
        {t('common.save')}
      </button>
      {save.isSuccess && <span role="status"> {t('stockLevel.saved')}</span>}
    </form>
  );
}
