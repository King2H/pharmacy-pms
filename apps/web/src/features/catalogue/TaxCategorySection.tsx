import { TAX_CATEGORIES, earliestChange, type TaxCategory } from '@pms/shared';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useProductTaxCategories, useScheduleTaxCategory, useWithdrawTaxCategory } from './queries.js';

/**
 * A product's tax category from a date (#129): the one in force today, the changes before and after it, and, for a
 * catalogue manager, a change from tomorrow or later with a reason. A sale applies the category of its business date.
 */
export function TaxCategorySection({ productId, canManage }: { productId: string; canManage: boolean }) {
  const { t } = useTranslation();
  const categories = useProductTaxCategories(productId);
  const withdraw = useWithdrawTaxCategory(productId);
  return (
    <section aria-labelledby="tax-category-title">
      <h2 id="tax-category-title">{t('products.taxCategoryTitle')}</h2>
      <p className="muted">{t('products.taxCategoryExplain')}</p>
      <QueryState query={categories}>
        {(data) => (
          <>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('tax.from')}</th>
                  <th scope="col">{t('products.taxCategory')}</th>
                  <th scope="col">{t('tax.status')}</th>
                  <th scope="col">{t('tax.reason')}</th>
                  {canManage && <th scope="col" />}
                </tr>
              </thead>
              <tbody>
                {data.changes.map((change) => (
                  <tr key={change.id}>
                    <td>
                      <DateText value={change.effectiveFrom} />
                    </td>
                    <td>{t(`products.taxCategories.${change.category}`)}</td>
                    <td>{t(`tax.statuses.${change.status}`)}</td>
                    <td>{change.reason ?? t('tax.fromStart')}</td>
                    {canManage && (
                      <td>
                        {change.status === 'scheduled' && (
                          <button
                            type="button"
                            className="link"
                            disabled={withdraw.isPending}
                            onClick={() => withdraw.mutate(change.id)}
                          >
                            {t('tax.withdraw')}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {withdraw.error && (
              <p role="alert" className="form-error">
                {errorMessage(t, withdraw.error)}
              </p>
            )}
            {canManage && <ScheduleCategory productId={productId} today={data.today} current={data.category} />}
          </>
        )}
      </QueryState>
    </section>
  );
}

function ScheduleCategory({ productId, today, current }: { productId: string; today: string; current: TaxCategory }) {
  const { t } = useTranslation();
  const schedule = useScheduleTaxCategory(productId);
  const [category, setCategory] = useState<TaxCategory>(current);
  const [effectiveFrom, setEffectiveFrom] = useState<string | null>(earliestChange(today));
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const reasonShort = reason.trim().length < 3;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (reasonShort || effectiveFrom === null) return;
    schedule.mutate(
      { category, effectiveFrom, reason: reason.trim() },
      {
        onSuccess: () => {
          setReason('');
          setChecked(false);
        },
      },
    );
  };
  const refusal =
    schedule.error instanceof ApiError && schedule.error.code === 'TAX_CHANGE_DATE'
      ? t('tax.startsAfterToday')
      : schedule.error && errorMessage(t, schedule.error);
  return (
    <form aria-labelledby="tax-category-change" onSubmit={submit} noValidate>
      <h3 id="tax-category-change">{t('products.taxCategoryChange')}</h3>
      <label>
        {t('products.taxCategory')}
        <select value={category} onChange={(event) => setCategory(event.target.value as TaxCategory)}>
          {TAX_CATEGORIES.map((code) => (
            <option key={code} value={code}>
              {t(`products.taxCategories.${code}`)}
            </option>
          ))}
        </select>
      </label>
      <DateField label={t('tax.from')} value={effectiveFrom} onChange={setEffectiveFrom} />
      <label>
        {t('tax.reason')}
        <input
          value={reason}
          maxLength={500}
          aria-invalid={checked && reasonShort}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      {refusal && (
        <p role="alert" className="form-error">
          {refusal}
        </p>
      )}
      <button type="submit" disabled={schedule.isPending}>
        {t('products.taxCategorySchedule')}
      </button>
    </form>
  );
}
