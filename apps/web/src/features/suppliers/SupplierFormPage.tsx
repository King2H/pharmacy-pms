import {
  EMAIL_PATTERN,
  MAX_PAYMENT_TERMS_DAYS,
  PHONE_PATTERN,
  SUPPLIER_CODE_PATTERN,
  TIN_PATTERN,
  type Supplier,
} from '@pms/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, Checkbox, PageContainer, PageHeader } from '../../components/ui/index.js';
import { fieldset, formAlert, legend } from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useCreateSupplier, useSupplier, useUpdateSupplier } from './queries.js';

/** Every field as the form holds it: text, '' for none. */
interface SupplierForm {
  code: string;
  name: string;
  tin: string;
  licenceNo: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  paymentTermsDays: string;
  notes: string;
  isActive: boolean;
}

const TEXT_FIELDS = ['tin', 'licenceNo', 'contactName', 'phone', 'email', 'address', 'notes'] as const;

function formValues(supplier?: Supplier): SupplierForm {
  return {
    code: supplier?.code ?? '',
    name: supplier?.name ?? '',
    tin: supplier?.tin ?? '',
    licenceNo: supplier?.licenceNo ?? '',
    contactName: supplier?.contactName ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
    paymentTermsDays: String(supplier?.paymentTermsDays ?? 0),
    notes: supplier?.notes ?? '',
    isActive: supplier?.isActive ?? true,
  };
}

/** An empty field, or one that matches the contract's pattern (as the API will check it). */
const emptyOr =
  (pattern: RegExp, tidy: (value: string) => string = (value) => value) =>
  (value: string) =>
    value.trim() === '' || pattern.test(tidy(value.trim()));

/** `/suppliers/new` and `/suppliers/:id/edit`. */
export function SupplierFormPage() {
  const { id } = useParams();
  const supplier = useSupplier(id);
  if (!id) return <SupplierEditor />;
  return <QueryState query={supplier}>{(s) => <SupplierEditor key={s.id} supplier={s} />}</QueryState>;
}

function SupplierEditor({ supplier }: { supplier?: Supplier }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateSupplier();
  const update = useUpdateSupplier(supplier?.id ?? '');
  const mutation = supplier ? update : create;
  const { register, handleSubmit, formState } = useForm<SupplierForm>({ defaultValues: formValues(supplier) });

  const taken = mutation.error instanceof ApiError && mutation.error.code === 'ALREADY_EXISTS';
  const error = (field: keyof SupplierForm, own?: string): string | undefined => {
    if (formState.errors[field]) return own ?? t('errors.required');
    if (taken && (mutation.error as ApiError).details.field === field) return t(`suppliers.taken.${field}`);
    return fieldIssue(mutation.error, field)?.message;
  };
  const anyFieldError = mutation.error instanceof ApiError && (mutation.error.issues.length > 0 || taken);

  const onSubmit = handleSubmit((form) => {
    const body = {
      name: form.name.trim(),
      paymentTermsDays: Number(form.paymentTermsDays),
      ...Object.fromEntries(TEXT_FIELDS.map((field) => [field, form[field].trim() === '' ? null : form[field].trim()])),
    };
    const done = (saved: Supplier) => void navigate(`/suppliers/${saved.id}`);
    if (supplier) update.mutate({ ...body, isActive: form.isActive }, { onSuccess: done });
    else create.mutate({ ...body, ...(form.code.trim() ? { code: form.code.trim() } : {}) }, { onSuccess: done });
  });

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: supplier ? `/suppliers/${supplier.id}` : '/suppliers', label: t('common.cancel') }}
          title={
            <span id="page-title">
              {supplier ? t('suppliers.editTitle', { name: supplier.name }) : t('suppliers.addTitle')}
            </span>
          }
        />
        <form className="flex max-w-2xl flex-col gap-6" onSubmit={onSubmit} noValidate aria-labelledby="page-title">
          {mutation.error && !anyFieldError && (
            <p role="alert" className={`${formAlert} mb-0`}>
              {errorMessage(t, mutation.error)}
            </p>
          )}
          <fieldset className={fieldset}>
            <legend className={legend}>{t('suppliers.identity')}</legend>
            {supplier ? (
              <p className="m-0 text-body text-text">
                {t('suppliers.code')}: <code>{supplier.code}</code>
              </p>
            ) : (
              <FormField
                label={t('suppliers.code')}
                hint={t('suppliers.codeHint')}
                autoComplete="off"
                error={error('code', t('suppliers.codeHint'))}
                {...register('code', { validate: emptyOr(SUPPLIER_CODE_PATTERN, (value) => value.toUpperCase()) })}
              />
            )}
            <FormField
              label={t('suppliers.name')}
              autoFocus
              error={error('name')}
              {...register('name', { validate: (value) => value.trim() !== '' })}
            />
            <FormField
              label={t('suppliers.tin')}
              hint={t('suppliers.tinHint')}
              inputMode="numeric"
              autoComplete="off"
              error={error('tin', t('suppliers.tinHint'))}
              {...register('tin', { validate: emptyOr(TIN_PATTERN, (value) => value.replace(/\s+/g, '')) })}
            />
            <FormField label={t('suppliers.licenceNo')} error={error('licenceNo')} {...register('licenceNo')} />
          </fieldset>
          <fieldset className={fieldset}>
            <legend className={legend}>{t('suppliers.contact')}</legend>
            <FormField label={t('suppliers.contactName')} error={error('contactName')} {...register('contactName')} />
            <FormField
              label={t('suppliers.phone')}
              type="tel"
              error={error('phone', t('suppliers.phoneHint'))}
              {...register('phone', { validate: emptyOr(PHONE_PATTERN, (value) => value.replace(/\s+/g, ' ')) })}
            />
            <FormField
              label={t('suppliers.email')}
              type="email"
              error={error('email', t('suppliers.emailHint'))}
              {...register('email', { validate: emptyOr(EMAIL_PATTERN) })}
            />
            <FormField label={t('suppliers.address')} error={error('address')} {...register('address')} />
          </fieldset>
          <fieldset className={fieldset}>
            <legend className={legend}>{t('suppliers.paymentHeading')}</legend>
            <FormField
              label={t('suppliers.paymentTermsDays')}
              hint={t('suppliers.paymentTermsHint')}
              inputMode="numeric"
              error={error('paymentTermsDays', t('suppliers.paymentTermsHint'))}
              {...register('paymentTermsDays', {
                validate: (value) => /^\d{1,3}$/.test(value.trim()) && Number(value) <= MAX_PAYMENT_TERMS_DAYS,
              })}
            />
            <FormField label={t('suppliers.notes')} error={error('notes')} {...register('notes')} />
            {supplier && <Checkbox label={t('suppliers.activeHelp')} {...register('isActive')} />}
          </fieldset>
          <div>
            <Button type="submit" variant="primary" disabled={mutation.isPending}>
              {supplier ? t('common.save') : t('suppliers.add')}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
  );
}
