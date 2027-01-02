import { TAX_CATEGORIES, earliestChange, type TaxCategory } from '@pms/shared';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, Field, Input, Select, Table, Td, Th } from '../../components/ui/index.js';
import { formAlert, formPanel, linkButton } from '../../components/ui/styles.js';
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
      <h2 id="tax-category-title" className="mt-0 mb-1 scroll-mt-4 text-section font-semibold text-text">
        {t('products.taxCategoryTitle')}
      </h2>
      <p className="mt-0 mb-4 text-body text-text-muted">{t('products.taxCategoryExplain')}</p>
      <QueryState query={categories}>
        {(data) => (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>{t('tax.from')}</Th>
                  <Th>{t('products.taxCategory')}</Th>
                  <Th>{t('tax.status')}</Th>
                  <Th>{t('tax.reason')}</Th>
                  {canManage && <Th />}
                </tr>
              </thead>
              <tbody>
                {data.changes.map((change) => (
                  <tr key={change.id}>
                    <Td>
                      <DateText value={change.effectiveFrom} />
                    </Td>
                    <Td>{t(`products.taxCategories.${change.category}`)}</Td>
                    <Td>{t(`tax.statuses.${change.status}`)}</Td>
                    <Td>{change.reason ?? t('tax.fromStart')}</Td>
                    {canManage && (
                      <Td>
                        {change.status === 'scheduled' && (
                          <button
                            type="button"
                            className={linkButton}
                            disabled={withdraw.isPending}
                            onClick={() => withdraw.mutate(change.id)}
                          >
                            {t('tax.withdraw')}
                          </button>
                        )}
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
            {withdraw.error && (
              <p role="alert" className={formAlert}>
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
    <form
      aria-labelledby="tax-category-change"
      onSubmit={submit}
      noValidate
      className={`${formPanel} flex max-w-xl flex-col gap-4`}
    >
      <h3 id="tax-category-change" className="m-0 text-body font-semibold text-text">
        {t('products.taxCategoryChange')}
      </h3>
      <div className="max-w-xs">
        <Field label={t('products.taxCategory')}>
          <Select value={category} onChange={(event) => setCategory(event.target.value as TaxCategory)}>
            {TAX_CATEGORIES.map((code) => (
              <option key={code} value={code}>
                {t(`products.taxCategories.${code}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <DateField label={t('tax.from')} value={effectiveFrom} onChange={setEffectiveFrom} />
      <Field label={t('tax.reason')}>
        <Input
          value={reason}
          maxLength={500}
          aria-invalid={checked && reasonShort}
          onChange={(event) => setReason(event.target.value)}
        />
      </Field>
      {refusal && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {refusal}
        </p>
      )}
      <div>
        <Button type="submit" disabled={schedule.isPending}>
          {t('products.taxCategorySchedule')}
        </Button>
      </div>
    </form>
  );
}
