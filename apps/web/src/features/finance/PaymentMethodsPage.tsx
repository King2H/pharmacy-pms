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
import {
  Button,
  Checkbox,
  EmptyState,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldError, fieldHint, fieldLabel, fieldStack, formAlert, formPanel } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('paymentMethods.title')}</span>}
          description={t('paymentMethods.intro')}
          actions={
            canManage &&
            editing === null && (
              <Button variant="primary" onClick={() => setEditing('new')}>
                {t('paymentMethods.add')}
              </Button>
            )
          }
        />
        {editing !== null && (
          <PaymentMethodEditor
            key={editing === 'new' ? 'new' : editing.id}
            method={editing === 'new' ? undefined : editing}
            onDone={() => setEditing(null)}
          />
        )}
        <FilterBar align="labels" role="search" label={t('paymentMethods.filters')}>
          <div className={fieldStack}>
            <label htmlFor="payment-method-search" className={fieldLabel}>
              {t('paymentMethods.search')}
            </label>
            <Input
              id="payment-method-search"
              type="search"
              autoComplete="off"
              value={searchText}
              aria-describedby="payment-method-search-hint"
              onChange={(event) => setSearchText(event.target.value)}
            />
            <p id="payment-method-search-hint" className={fieldHint}>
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
        </FilterBar>
        <QueryState query={methods}>
          {({ paymentMethods }) =>
            paymentMethods.length === 0 ? (
              <div role="status">
                <EmptyState message={t('paymentMethods.none')} />
              </div>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th numeric>{t('paymentMethods.order')}</Th>
                    <Th>{t('paymentMethods.code')}</Th>
                    <Th>{t('paymentMethods.name')}</Th>
                    <Th>{t('paymentMethods.kind')}</Th>
                    <Th>{t('paymentMethods.reference')}</Th>
                    <Th>{t('admin.active')}</Th>
                    {canManage && (
                      <Th>
                        <span className="sr-only">{t('paymentMethods.edit')}</span>
                      </Th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {paymentMethods.map((method) => (
                    <tr key={method.id}>
                      <Td numeric>{method.sortOrder}</Td>
                      <Td>
                        <code>{method.code}</code>
                      </Td>
                      <Td>{name(method)}</Td>
                      <Td>{t(`paymentMethods.kinds.${method.kind}`)}</Td>
                      <Td>{method.requiresReference ? t('common.yes') : t('common.no')}</Td>
                      <Td>{method.isActive ? t('common.yes') : t('common.no')}</Td>
                      {canManage && (
                        <Td>
                          <Button
                            onClick={() => setEditing(method)}
                            aria-label={t('paymentMethods.editNamed', { name: method.nameEn })}
                          >
                            {t('paymentMethods.edit')}
                          </Button>
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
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
    <form
      className={`${formPanel} flex max-w-2xl flex-col gap-4`}
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="method-form-title"
    >
      <h2 id="method-form-title" className="m-0 text-section font-semibold text-text">
        {method ? t('paymentMethods.editTitle', { name: method.nameEn }) : t('paymentMethods.addTitle')}
      </h2>
      {mutation.error && !anyFieldError && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, mutation.error)}
        </p>
      )}
      {method ? (
        <p className="m-0 text-body text-text">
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
        <div className={fieldStack}>
          <Checkbox label={t('paymentMethods.requiresReference')} {...register('requiresReference')} />
          {error('requiresReference') && <p className={fieldError}>{error('requiresReference')}</p>}
        </div>
      )}
      {method && method.kind !== 'cash' && (
        <div className={fieldStack}>
          <Checkbox label={t('paymentMethods.activeHelp')} {...register('isActive')} />
          {error('isActive') && <p className={fieldError}>{error('isActive')}</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={mutation.isPending}>
          {method ? t('common.save') : t('paymentMethods.add')}
        </Button>
        <Button onClick={onDone}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}
