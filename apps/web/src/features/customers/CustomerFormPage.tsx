import { AMOUNT_PATTERN, PHONE_PATTERN, SUPPLIER_CODE_PATTERN, TIN_PATTERN, type Customer } from '@pms/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useCreateCustomer, useCustomer, useUpdateCustomer } from './queries.js';

/** Every field as the form holds it: text, '' for none. */
interface CustomerForm {
  code: string;
  name: string;
  tin: string;
  contactName: string;
  phone: string;
  address: string;
  creditLimit: string;
  paymentTermsDays: string;
  notes: string;
  isActive: boolean;
}

const TEXT_FIELDS = ['tin', 'contactName', 'phone', 'address', 'notes'] as const;

function formValues(customer?: Customer): CustomerForm {
  return {
    code: customer?.code ?? '',
    name: customer?.name ?? '',
    tin: customer?.tin ?? '',
    contactName: customer?.contactName ?? '',
    phone: customer?.phone ?? '',
    address: customer?.address ?? '',
    creditLimit: customer?.creditLimit ?? '0',
    paymentTermsDays: String(customer?.paymentTermsDays ?? 30),
    notes: customer?.notes ?? '',
    isActive: customer?.isActive ?? true,
  };
}

/** An empty field, or one that matches the contract's pattern (as the API will check it). */
const emptyOr =
  (pattern: RegExp, tidy: (value: string) => string = (value) => value) =>
  (value: string) =>
    value.trim() === '' || pattern.test(tidy(value.trim()));

/** A credit limit: birr, up to 2 decimals, not below zero. */
const isLimit = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.trim().startsWith('-');
/** Whole days from 0 (due at once) to 365, as the contract has them. */
const isTerms = (value: string) => /^\d{1,3}$/.test(value.trim()) && Number(value.trim()) <= 365;

/** `/customers/new` and `/customers/:id/edit` (finance.manage). */
export function CustomerFormPage() {
  const { id } = useParams();
  const customer = useCustomer(id);
  if (!id) return <CustomerEditor />;
  return <QueryState query={customer}>{(c) => <CustomerEditor key={c.id} customer={c} />}</QueryState>;
}

function CustomerEditor({ customer }: { customer?: Customer }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateCustomer();
  const update = useUpdateCustomer(customer?.id ?? '');
  const mutation = customer ? update : create;
  const { register, handleSubmit, formState } = useForm<CustomerForm>({ defaultValues: formValues(customer) });

  const taken = mutation.error instanceof ApiError && mutation.error.code === 'ALREADY_EXISTS';
  const error = (field: keyof CustomerForm, own?: string): string | undefined => {
    if (formState.errors[field]) return own ?? t('errors.required');
    if (taken && (mutation.error as ApiError).details.field === field) return t(`customers.taken.${field}`);
    return fieldIssue(mutation.error, field)?.message;
  };
  const anyFieldError = mutation.error instanceof ApiError && (mutation.error.issues.length > 0 || taken);

  const onSubmit = handleSubmit((form) => {
    const body = {
      name: form.name.trim(),
      creditLimit: form.creditLimit.trim(),
      paymentTermsDays: Number(form.paymentTermsDays.trim()),
      ...Object.fromEntries(TEXT_FIELDS.map((field) => [field, form[field].trim() === '' ? null : form[field].trim()])),
    };
    const done = () => void navigate('/customers');
    if (customer) update.mutate({ ...body, isActive: form.isActive }, { onSuccess: done });
    else create.mutate({ ...body, ...(form.code.trim() ? { code: form.code.trim() } : {}) }, { onSuccess: done });
  });

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/customers">{t('common.cancel')}</Link>
      </p>
      <h1 id="page-title">{customer ? t('customers.editTitle', { name: customer.name }) : t('customers.addTitle')}</h1>
      <form className="product-form" onSubmit={onSubmit} noValidate aria-labelledby="page-title">
        {mutation.error && !anyFieldError && (
          <p role="alert" className="form-error">
            {errorMessage(t, mutation.error)}
          </p>
        )}
        <fieldset>
          <legend>{t('customers.identity')}</legend>
          {customer ? (
            <p>
              {t('customers.code')}: <code>{customer.code}</code>
            </p>
          ) : (
            <FormField
              label={t('customers.code')}
              hint={t('customers.codeHint')}
              autoComplete="off"
              error={error('code', t('customers.codeHint'))}
              {...register('code', { validate: emptyOr(SUPPLIER_CODE_PATTERN, (value) => value.toUpperCase()) })}
            />
          )}
          <FormField
            label={t('customers.name')}
            autoFocus
            error={error('name')}
            {...register('name', { validate: (value) => value.trim() !== '' })}
          />
          <FormField
            label={t('customers.tin')}
            hint={t('suppliers.tinHint')}
            inputMode="numeric"
            autoComplete="off"
            error={error('tin', t('suppliers.tinHint'))}
            {...register('tin', { validate: emptyOr(TIN_PATTERN, (value) => value.replace(/\s+/g, '')) })}
          />
        </fieldset>
        <fieldset>
          <legend>{t('customers.contact')}</legend>
          <FormField label={t('customers.contactName')} error={error('contactName')} {...register('contactName')} />
          <FormField
            label={t('customers.phone')}
            type="tel"
            error={error('phone', t('suppliers.phoneHint'))}
            {...register('phone', { validate: emptyOr(PHONE_PATTERN, (value) => value.replace(/\s+/g, ' ')) })}
          />
          <FormField label={t('customers.address')} error={error('address')} {...register('address')} />
        </fieldset>
        <fieldset>
          <legend>{t('customers.creditHeading')}</legend>
          <FormField
            label={t('customers.creditLimit')}
            hint={t('customers.creditLimitHint')}
            inputMode="decimal"
            error={error('creditLimit', t('customers.creditLimitHint'))}
            {...register('creditLimit', { validate: isLimit })}
          />
          <FormField
            label={t('customers.paymentTermsDays')}
            hint={t('customers.paymentTermsDaysHint')}
            inputMode="numeric"
            error={error('paymentTermsDays', t('customers.paymentTermsDaysHint'))}
            {...register('paymentTermsDays', { validate: isTerms })}
          />
          <FormField label={t('customers.notes')} error={error('notes')} {...register('notes')} />
          {customer && (
            <div className="field">
              <label>
                <input type="checkbox" {...register('isActive')} /> {t('customers.activeHelp')}
              </label>
            </div>
          )}
        </fieldset>
        <button type="submit" className="primary" disabled={mutation.isPending}>
          {customer ? t('common.save') : t('customers.add')}
        </button>
      </form>
    </section>
  );
}
