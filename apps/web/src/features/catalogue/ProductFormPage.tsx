import {
  CONTROLLED_SCHEDULES,
  PRODUCT_CLASSES,
  PRODUCT_CODE_PATTERN,
  PRODUCT_REFERENCE_FIELDS,
  STRENGTH_UNITS,
  TAX_CATEGORIES,
  type ControlledSchedule,
  type Product,
  type ProductClass,
  type ProductReferenceField,
  type StrengthUnit,
  type TaxCategory,
} from '@pms/shared';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { Button, Checkbox, PageContainer, PageHeader } from '../../components/ui/index.js';
import { fieldHint, fieldset, formAlert, legend } from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { GenericPicker, type PickedGeneric } from './GenericPicker.js';
import { useCreateProduct, useProduct, useUpdateProduct } from './queries.js';
import { ReferencePicker, type PickedReference } from './ReferencePicker.js';

/** Every field as the form holds it: text, '' for none; a record picked by search, or null. */
type ProductForm = {
  internalCode: string;
  brandName: string;
  generic: PickedGeneric | null;
  strengthValue: string;
  strengthUnit: string;
  strengthText: string;
  productClass: string;
  controlledSchedule: string;
  taxCategory: string;
  efdaRegNo: string;
  isActive: boolean;
} & Record<ProductReferenceField, PickedReference | null>;

const REFERENCE_FIELDS = Object.keys(PRODUCT_REFERENCE_FIELDS) as ProductReferenceField[];

/** The product's field for each reference, as the API answers it. */
const ANSWER_FIELD = {
  dosageFormId: 'dosageForm',
  routeId: 'route',
  categoryId: 'category',
  therapeuticClassId: 'therapeuticClass',
  manufacturerId: 'manufacturer',
  countryId: 'country',
  storageConditionId: 'storageCondition',
} as const satisfies Record<ProductReferenceField, keyof Product>;

function formValues(product?: Product): ProductForm {
  const references = Object.fromEntries(
    REFERENCE_FIELDS.map((field) => [field, product?.[ANSWER_FIELD[field]] ?? null]),
  ) as Record<ProductReferenceField, PickedReference | null>;
  return {
    internalCode: product?.internalCode ?? '',
    brandName: product?.brandName ?? '',
    generic: product?.generic ?? null,
    strengthValue: product?.strengthValue ?? '',
    strengthUnit: product?.strengthUnit ?? '',
    strengthText: product?.strengthText ?? '',
    productClass: product?.productClass ?? 'otc',
    controlledSchedule: product?.controlledSchedule ?? '',
    taxCategory: product?.taxCategory ?? 'standard',
    efdaRegNo: product?.efdaRegNo ?? '',
    isActive: product?.isActive ?? true,
    ...references,
  };
}

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** What the API takes, from the form (the internal code and activation are added by the caller). */
function requestBody(form: ProductForm) {
  return {
    brandName: form.brandName.trim(),
    genericId: form.generic?.id ?? null,
    strengthValue: orNull(form.strengthValue),
    strengthUnit: orNull(form.strengthUnit) as StrengthUnit | null,
    strengthText: orNull(form.strengthText),
    ...(Object.fromEntries(REFERENCE_FIELDS.map((field) => [field, form[field]?.id ?? null])) as Record<
      ProductReferenceField,
      string | null
    >),
    categoryId: (form.categoryId as PickedReference).id,
    productClass: form.productClass as ProductClass,
    controlledSchedule:
      form.productClass === 'controlled' ? (orNull(form.controlledSchedule) as ControlledSchedule) : null,
    taxCategory: form.taxCategory as TaxCategory,
    efdaRegNo: orNull(form.efdaRegNo),
  };
}

/** `/products/new` and `/products/:id/edit`. */
export function ProductFormPage() {
  const { id } = useParams();
  const product = useProduct(id);
  if (!id) return <ProductEditor />;
  return <QueryState query={product}>{(p) => <ProductEditor key={p.id} product={p} />}</QueryState>;
}

function ProductEditor({ product }: { product?: Product }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateProduct();
  const update = useUpdateProduct(product?.id ?? '');
  const mutation = product ? update : create;
  const { register, handleSubmit, formState, control } = useForm<ProductForm>({ defaultValues: formValues(product) });
  const productClass = useWatch({ control, name: 'productClass' });

  const error = (field: keyof ProductForm, own?: string): string | undefined => {
    if (formState.errors[field]) return own ?? t('errors.required');
    if (field === 'internalCode' && mutation.error instanceof ApiError && mutation.error.code === 'ALREADY_EXISTS')
      return t('products.codeTaken');
    return fieldIssue(mutation.error, field)?.message;
  };
  const anyFieldError =
    mutation.error instanceof ApiError &&
    (mutation.error.issues.length > 0 || mutation.error.code === 'ALREADY_EXISTS');

  const onSubmit = handleSubmit((form) => {
    const body = requestBody(form);
    const done = (saved: Product) => void navigate(`/products/${saved.id}`);
    // The tax category of a product changes from a date, on the product page (#129).
    const changes: Partial<typeof body> = { ...body };
    delete changes.taxCategory;
    if (product) update.mutate({ ...changes, isActive: form.isActive }, { onSuccess: done });
    else
      create.mutate(
        { ...body, ...(orNull(form.internalCode) ? { internalCode: form.internalCode.trim() } : {}) },
        { onSuccess: done },
      );
  });

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: product ? `/products/${product.id}` : '/products', label: t('common.cancel') }}
          title={
            <span id="page-title">
              {product ? t('products.editTitle', { name: product.brandName }) : t('products.addTitle')}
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
            <legend className={legend}>{t('products.identity')}</legend>
            {product ? (
              <p className="m-0 text-body text-text">
                {t('products.internalCode')}: <code>{product.internalCode}</code>
              </p>
            ) : (
              <FormField
                label={t('products.internalCode')}
                hint={t('products.internalCodeHint')}
                autoComplete="off"
                error={error('internalCode', t('products.internalCodeHint'))}
                {...register('internalCode', {
                  validate: (value) => value.trim() === '' || PRODUCT_CODE_PATTERN.test(value.trim().toUpperCase()),
                })}
              />
            )}
            <FormField
              label={t('products.brandName')}
              autoFocus
              error={error('brandName')}
              {...register('brandName', { validate: (value) => value.trim() !== '' })}
            />
            <Controller
              control={control}
              name="generic"
              render={({ field }) => (
                <GenericPicker
                  label={t('products.generic')}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  inputRef={field.ref}
                  error={fieldIssue(mutation.error, 'genericId')?.message}
                />
              )}
            />
            <FormField
              label={t('products.efdaRegNo')}
              autoComplete="off"
              error={error('efdaRegNo')}
              {...register('efdaRegNo')}
            />
          </fieldset>

          <fieldset className={fieldset}>
            <legend className={legend}>{t('products.strength')}</legend>
            <p className={fieldHint}>{t('products.strengthHint')}</p>
            <FormField
              label={t('products.strengthValue')}
              inputMode="decimal"
              error={error('strengthValue', t('products.strengthValueHint'))}
              {...register('strengthValue', { pattern: /^\s*(\d{1,10}(\.\d{1,4})?)?\s*$/ })}
            />
            <SelectField label={t('products.strengthUnit')} error={error('strengthUnit')} {...register('strengthUnit')}>
              <option value="">{t('common.none')}</option>
              {STRENGTH_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </SelectField>
            <FormField
              label={t('products.strengthText')}
              hint={t('products.strengthTextHint')}
              error={error('strengthText')}
              {...register('strengthText')}
            />
          </fieldset>

          <fieldset className={fieldset}>
            <legend className={legend}>{t('products.attributes')}</legend>
            {REFERENCE_FIELDS.map((name) => (
              <Controller
                key={name}
                control={control}
                name={name}
                rules={{ required: name === 'categoryId' }}
                render={({ field }) => (
                  <ReferencePicker
                    kind={PRODUCT_REFERENCE_FIELDS[name]}
                    label={t(`products.fields.${name}`)}
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    inputRef={field.ref}
                    required={name === 'categoryId'}
                    clearable={name !== 'categoryId'}
                    error={error(name)}
                  />
                )}
              />
            ))}
          </fieldset>

          <fieldset className={fieldset}>
            <legend className={legend}>{t('products.regulation')}</legend>
            <SelectField label={t('products.productClass')} error={error('productClass')} {...register('productClass')}>
              {PRODUCT_CLASSES.map((code) => (
                <option key={code} value={code}>
                  {t(`products.classes.${code}`)}
                </option>
              ))}
            </SelectField>
            {productClass === 'controlled' && (
              <SelectField
                label={t('products.controlledSchedule')}
                error={error('controlledSchedule')}
                {...register('controlledSchedule', { required: true })}
              >
                <option value="">{t('products.choose')}</option>
                {CONTROLLED_SCHEDULES.map((code) => (
                  <option key={code} value={code}>
                    {t(`products.schedules.${code}`)}
                  </option>
                ))}
              </SelectField>
            )}
            {product ? (
              <p className={fieldHint}>
                {t('products.taxCategoryNow', { category: t(`products.taxCategories.${product.taxCategory}`) })}
              </p>
            ) : (
              <SelectField
                label={t('products.taxCategory')}
                hint={t('products.taxCategoryHint')}
                error={error('taxCategory')}
                {...register('taxCategory')}
              >
                {TAX_CATEGORIES.map((code) => (
                  <option key={code} value={code}>
                    {t(`products.taxCategories.${code}`)}
                  </option>
                ))}
              </SelectField>
            )}
            {product && <Checkbox label={t('products.activeHelp')} {...register('isActive')} />}
          </fieldset>

          <div>
            <Button type="submit" variant="primary" disabled={mutation.isPending}>
              {product ? t('common.save') : t('products.add')}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
  );
}
