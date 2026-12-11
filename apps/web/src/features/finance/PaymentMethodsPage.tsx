import {
  PAYMENT_METHOD_CODE_PATTERN,
  PAYMENT_METHOD_KINDS,
  UNREFERENCED_PAYMENT_METHOD_KINDS,
  type PaymentMethod,
  type PaymentMethodKind,
  type PaymentMethodQuery,
} from '@pms/shared';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { useCreatePaymentMethod, usePaymentMethods, useUpdatePaymentMethod } from './queries.js';

/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/**
 * Payment methods (#85): the ways the counter takes money, in the order it offers them. Found by search like every
 * other list. Finance adds one, renames it, reorders it or switches it off; its code and kind never change, and cash
 * is always on.
 */
export function PaymentMethodsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const canManage = permissions.includes('finance.manage');
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [status, setStatus] = useState<PaymentMethodQuery['status']>('all');
  const [editing, setEditing] = useState<PaymentMethod | 'new' | null>(null);
  const methods = usePaymentMethods({ status, search: search || undefined });

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchText.trim();
      if (trimmed !== search) setParams(trimmed ? { q: trimmed } : {}, { replace: true });
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });

  const name = (method: PaymentMethod) => (i18n.language === 'am' && method.nameAm) || method.nameEn;

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('paymentMethods.title')}</h1>
        {canManage && editing === null && (
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            {t('paymentMethods.add')}
          </button>
        )}
      </div>
      <p>{t('paymentMethods.intro')}</p>
      {editing !== null && (
        <PaymentMethodEditor
          key={editing === 'new' ? 'new' : editing.id}
          method={editing === 'new' ? undefined : editing}
          onDone={() => setEditing(null)}
        />
      )}
      <div className="filters" role="search" aria-label={t('paymentMethods.filters')}>
        <div className="field">
          <label htmlFor="payment-method-search">{t('paymentMethods.search')}</label>
          <input
            id="payment-method-search"
            type="search"
            autoComplete="off"
            value={searchText}
            aria-describedby="payment-method-search-hint"
            onChange={(event) => setSearchText(event.target.value)}
          />
          <p id="payment-method-search-hint" className="field-hint">
            {t('paymentMethods.searchHint')}
          </p>
        </div>
        <SelectField
          label={t('products.status')}
          value={status}
          onChange={(event) => setStatus(event.target.value as PaymentMethodQuery['status'])}
        >
          <option value="active">{t('products.statuses.active')}</option>
          <option value="inactive">{t('products.statuses.inactive')}</option>
          <option value="all">{t('products.statuses.all')}</option>
        </SelectField>
      </div>
      <QueryState query={methods}>
        {({ paymentMethods }) =>
          paymentMethods.length === 0 ? (
            <p role="status">{t('paymentMethods.none')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('paymentMethods.order')}</th>
                  <th scope="col">{t('paymentMethods.code')}</th>
                  <th scope="col">{t('paymentMethods.name')}</th>
                  <th scope="col">{t('paymentMethods.kind')}</th>
                  <th scope="col">{t('paymentMethods.reference')}</th>
                  <th scope="col">{t('admin.active')}</th>
                  {canManage && (
                    <th scope="col">
                      <span className="visually-hidden">{t('paymentMethods.edit')}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {paymentMethods.map((method) => (
                  <tr key={method.id}>
                    <td className="number">{method.sortOrder}</td>
                    <td>
                      <code>{method.code}</code>
                    </td>
                    <td>{name(method)}</td>
                    <td>{t(`paymentMethods.kinds.${method.kind}`)}</td>
                    <td>{method.requiresReference ? t('common.yes') : t('common.no')}</td>
                    <td>{method.isActive ? t('common.yes') : t('common.no')}</td>
                    {canManage && (
                      <td>
                        <button
                          type="button"
                          onClick={() => setEditing(method)}
                          aria-label={t('paymentMethods.editNamed', { name: method.nameEn })}
                        >
                          {t('paymentMethods.edit')}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </QueryState>
    </section>
  );
}

interface MethodForm {
  code: string;
  nameEn: string;
  nameAm: string;
  kind: PaymentMethodKind;
  requiresReference: boolean;
  sortOrder: string;
  isActive: boolean;
}

const takesNoReference = (kind: PaymentMethodKind) => UNREFERENCED_PAYMENT_METHOD_KINDS.includes(kind);

function PaymentMethodEditor({ method, onDone }: { method?: PaymentMethod; onDone: () => void }) {
  const { t } = useTranslation();
  const create = useCreatePaymentMethod();
  const update = useUpdatePaymentMethod();
  const mutation = method ? update : create;
  const { register, handleSubmit, formState, control } = useForm<MethodForm>({
    defaultValues: {
      code: method?.code ?? '',
      nameEn: method?.nameEn ?? '',
      nameAm: method?.nameAm ?? '',
      kind: method?.kind ?? 'mobile_money',
      requiresReference: method?.requiresReference ?? true,
      sortOrder: String(method?.sortOrder ?? 100),
      isActive: method?.isActive ?? true,
    },
  });
  const kind = useWatch({ control, name: 'kind' });
  const noReference = takesNoReference(kind);

  const taken = mutation.error instanceof ApiError && mutation.error.code === 'ALREADY_EXISTS';
  const error = (field: keyof MethodForm, own?: string): string | undefined => {
    if (formState.errors[field]) return own ?? t('errors.required');
    if (taken && (mutation.error as ApiError).details.field === field) return t(`paymentMethods.taken.${field}`);
    return fieldIssue(mutation.error, field)?.message;
  };
  const anyFieldError = mutation.error instanceof ApiError && (mutation.error.issues.length > 0 || taken);

  const onSubmit = handleSubmit((form) => {
    const common = {
      nameEn: form.nameEn.trim(),
      nameAm: form.nameAm.trim() === '' ? null : form.nameAm.trim(),
      requiresReference: takesNoReference(form.kind) ? false : form.requiresReference,
      sortOrder: Number(form.sortOrder),
    };
    if (method) update.mutate({ id: method.id, body: { ...common, isActive: form.isActive } }, { onSuccess: onDone });
    else create.mutate({ ...common, code: form.code.trim().toUpperCase(), kind: form.kind }, { onSuccess: onDone });
  });

  return (
    <form className="product-form" onSubmit={onSubmit} noValidate aria-labelledby="method-form-title">
      <h2 id="method-form-title">
        {method ? t('paymentMethods.editTitle', { name: method.nameEn }) : t('paymentMethods.addTitle')}
      </h2>
      {mutation.error && !anyFieldError && (
        <p role="alert" className="form-error">
          {errorMessage(t, mutation.error)}
        </p>
      )}
      {method ? (
        <p>
          {t('paymentMethods.code')}: <code>{method.code}</code> · {t(`paymentMethods.kinds.${method.kind}`)}
        </p>
      ) : (
        <>
          <FormField
            label={t('paymentMethods.code')}
            hint={t('paymentMethods.codeHint')}
            autoComplete="off"
            autoFocus
            error={error('code', t('paymentMethods.codeHint'))}
            {...register('code', { validate: (value) => PAYMENT_METHOD_CODE_PATTERN.test(value.trim().toUpperCase()) })}
          />
          <SelectField
            label={t('paymentMethods.kind')}
            hint={t('paymentMethods.kindHint')}
            error={error('kind')}
            {...register('kind')}
          >
            {PAYMENT_METHOD_KINDS.map((value) => (
              <option key={value} value={value}>
                {t(`paymentMethods.kinds.${value}`)}
              </option>
            ))}
          </SelectField>
        </>
      )}
      <FormField
        label={t('paymentMethods.nameEn')}
        error={error('nameEn')}
        {...register('nameEn', { validate: (value) => value.trim() !== '' && value.trim().length <= 60 })}
      />
      <FormField label={t('paymentMethods.nameAm')} error={error('nameAm')} {...register('nameAm')} />
      <FormField
        label={t('paymentMethods.order')}
        hint={t('paymentMethods.orderHint')}
        inputMode="numeric"
        error={error('sortOrder', t('paymentMethods.orderHint'))}
        {...register('sortOrder', { validate: (value) => /^\d{1,3}$/.test(value.trim()) })}
      />
      {!noReference && (
        <div className="field">
          <label>
            <input type="checkbox" {...register('requiresReference')} /> {t('paymentMethods.requiresReference')}
          </label>
          {error('requiresReference') && <p className="field-error">{error('requiresReference')}</p>}
        </div>
      )}
      {method && method.kind !== 'cash' && (
        <div className="field">
          <label>
            <input type="checkbox" {...register('isActive')} /> {t('paymentMethods.activeHelp')}
          </label>
          {error('isActive') && <p className="field-error">{error('isActive')}</p>}
        </div>
      )}
      <div>
        <button type="submit" className="primary" disabled={mutation.isPending}>
          {method ? t('common.save') : t('paymentMethods.add')}
        </button>{' '}
        <button type="button" onClick={onDone}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
