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
import { useForm, useWatch, type UseFormRegister } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { localName } from './labels.js';
import {
  useCreateProduct,
  useGenerics,
  useLists,
  useProduct,
  useReferenceEntries,
  useUpdateProduct,
} from './queries.js';

/** Every field as the form holds it: text, '' for none. */
type ProductForm = {
  internalCode: string;
  brandName: string;
  genericId: string;
  strengthValue: string;
  strengthUnit: string;
  strengthText: string;
  productClass: string;
  controlledSchedule: string;
  taxCategory: string;
  efdaRegNo: string;
  isActive: boolean;
} & Record<ProductReferenceField, string>;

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
    REFERENCE_FIELDS.map((field) => [field, product?.[ANSWER_FIELD[field]]?.id ?? '']),
  ) as Record<ProductReferenceField, string>;
  return {
    internalCode: product?.internalCode ?? '',
    brandName: product?.brandName ?? '',
    genericId: product?.generic?.id ?? '',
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
    genericId: orNull(form.genericId),
    strengthValue: orNull(form.strengthValue),
    strengthUnit: orNull(form.strengthUnit) as StrengthUnit | null,
    strengthText: orNull(form.strengthText),
    ...(Object.fromEntries(REFERENCE_FIELDS.map((field) => [field, orNull(form[field])])) as Record<
      ProductReferenceField,
      string | null
    >),
    categoryId: form.categoryId,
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
  // The choices must be there before the form sets its selects, or a select would show none.
  const all = useLists(Object.values(PRODUCT_REFERENCE_FIELDS));
  if (!id) return <QueryState query={all}>{() => <ProductEditor />}</QueryState>;
  return (
    <QueryState query={all}>
      {() => <QueryState query={product}>{(p) => <ProductEditor key={p.id} product={p} />}</QueryState>}
    </QueryState>
  );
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
    if (product) update.mutate({ ...body, isActive: form.isActive }, { onSuccess: done });
    else
      create.mutate(
        { ...body, ...(orNull(form.internalCode) ? { internalCode: form.internalCode.trim() } : {}) },
        { onSuccess: done },
      );
  });

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to={product ? `/products/${product.id}` : '/products'}>{t('common.cancel')}</Link>
      </p>
      <h1 id="page-title">{product ? t('products.editTitle', { name: product.brandName }) : t('products.addTitle')}</h1>
      <form className="product-form" onSubmit={onSubmit} noValidate aria-labelledby="page-title">
        {mutation.error && !anyFieldError && (
          <p role="alert" className="form-error">
            {errorMessage(t, mutation.error)}
          </p>
        )}
        <fieldset>
          <legend>{t('products.identity')}</legend>
          {product ? (
            <p>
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
          <GenericSelect register={register} current={product?.generic ?? null} error={error('genericId')} />
          <FormField
            label={t('products.efdaRegNo')}
            autoComplete="off"
            error={error('efdaRegNo')}
            {...register('efdaRegNo')}
          />
        </fieldset>

        <fieldset>
          <legend>{t('products.strength')}</legend>
          <p className="field-hint">{t('products.strengthHint')}</p>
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

        <fieldset>
          <legend>{t('products.attributes')}</legend>
          {REFERENCE_FIELDS.map((field) => (
            <ReferenceSelect
              key={field}
              field={field}
              register={register}
              current={product?.[ANSWER_FIELD[field]] ?? null}
              error={error(field)}
            />
          ))}
        </fieldset>

        <fieldset>
          <legend>{t('products.regulation')}</legend>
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
          {product && (
            <div className="field">
              <label>
                <input type="checkbox" {...register('isActive')} /> {t('products.activeHelp')}
              </label>
            </div>
          )}
        </fieldset>

        <button type="submit" className="primary" disabled={mutation.isPending}>
          {product ? t('common.save') : t('products.add')}
        </button>
      </form>
    </section>
  );
}

type Current = { id: string; nameEn: string; nameAm: string } | null;

/** A list's active entries, and the product's own entry even if it has been deactivated since. */
function ReferenceSelect({
  field,
  register,
  current,
  error,
}: {
  field: ProductReferenceField;
  register: UseFormRegister<ProductForm>;
  current: Current;
  error?: string;
}) {
  const { t, i18n } = useTranslation();
  const kind = PRODUCT_REFERENCE_FIELDS[field];
  const entries = useReferenceEntries(kind);
  const options = (entries.data ?? []).filter((entry) => entry.isActive || entry.id === current?.id);
  const required = field === 'categoryId';
  return (
    <SelectField label={t(`products.fields.${field}`)} error={error} {...register(field, { required })}>
      <option value="">{required ? t('products.choose') : t('common.none')}</option>
      {options.map((entry) => (
        <option key={entry.id} value={entry.id}>
          {localName(entry, i18n.language)}
          {entry.isActive ? '' : ` (${t('products.inactive')})`}
        </option>
      ))}
    </SelectField>
  );
}

function GenericSelect({
  register,
  current,
  error,
}: {
  register: UseFormRegister<ProductForm>;
  current: { id: string; innName: string } | null;
  error?: string;
}) {
  const { t } = useTranslation();
  const generics = useGenerics();
  const options = (generics.data ?? []).filter((generic) => generic.isActive || generic.id === current?.id);
  return (
    <SelectField label={t('products.generic')} error={error} {...register('genericId')}>
      <option value="">{t('common.none')}</option>
      {options.map((generic) => (
        <option key={generic.id} value={generic.id}>
          {generic.innName}
          {generic.isActive ? '' : ` (${t('products.inactive')})`}
        </option>
      ))}
    </SelectField>
  );
}
