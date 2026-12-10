import { UNIT_COST_PATTERN, type CreatePurchaseOrderRequest, type PurchaseOrder } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { unitName, useProducts, useUnits } from '../catalogue/index.js';
import { useSuppliers } from '../suppliers/index.js';
import { usePurchaseOrder, useReorderSuggestions, useSavePurchaseOrder } from './queries.js';

interface LineForm {
  productId: string;
  brandName: string;
  internalCode: string;
  /** '' until the product's units are known: then its largest purchasable unit. */
  productUnitId: string;
  quantity: string;
  estUnitCost: string;
}

interface OrderForm {
  supplierId: string;
  expectedDate: string | null;
  notes: string;
  lines: LineForm[];
}

const WHOLE = /^\d{1,9}$/;
const cost = (value: string) => value.trim() === '' || (UNIT_COST_PATTERN.test(value.trim()) && !value.includes('-'));

function formValues(order?: PurchaseOrder): OrderForm {
  return {
    supplierId: order?.supplier.id ?? '',
    expectedDate: order?.expectedDate ?? null,
    notes: order?.notes ?? '',
    lines: (order?.lines ?? []).map((line) => ({
      productId: line.productId,
      brandName: line.brandName,
      internalCode: line.internalCode,
      productUnitId: line.productUnitId,
      quantity: String(line.quantity),
      estUnitCost: line.estUnitCost ?? '',
    })),
  };
}

/** `/purchase-orders/new` and `/purchase-orders/:id/edit` (drafts only). */
export function PurchaseOrderFormPage() {
  const { id } = useParams();
  const order = usePurchaseOrder(id);
  if (!id) return <OrderEditor />;
  return <QueryState query={order}>{(o) => <OrderEditor key={o.id} order={o} />}</QueryState>;
}

function OrderEditor({ order }: { order?: PurchaseOrder }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const save = useSavePurchaseOrder(order?.id);
  const suppliers = useSuppliers({ status: 'active', pageSize: 200 });
  const form = useForm<OrderForm>({ defaultValues: formValues(order) });
  const { register, handleSubmit, formState, control, setValue, getValues } = form;
  const expectedDate = useWatch({ control, name: 'expectedDate' });
  const lines = useFieldArray({ control, name: 'lines' });
  const suggest = useReorderSuggestions();
  const [suggested, setSuggested] = useState<number | null>(null);

  if (order && order.status !== 'draft') {
    return <p role="alert">{t('purchaseOrders.notDraft')}</p>;
  }

  const addSuggestions = async () => {
    const present = new Set(getValues('lines').map((line) => line.productId));
    const fresh = (await suggest.mutateAsync()).filter((s) => !present.has(s.productId));
    lines.append(
      fresh.map((s) => ({
        productId: s.productId,
        brandName: s.brandName,
        internalCode: s.internalCode,
        productUnitId: s.productUnitId,
        quantity: String(s.quantity),
        estUnitCost: '',
      })),
    );
    setSuggested(fresh.length);
  };

  const submit = handleSubmit(async (values) => {
    const body: CreatePurchaseOrderRequest = {
      supplierId: values.supplierId,
      expectedDate: values.expectedDate,
      notes: values.notes.trim() || null,
      lines: values.lines.map((line) => ({
        productUnitId: line.productUnitId,
        quantity: Number(line.quantity),
        estUnitCost: line.estUnitCost.trim() || null,
      })),
    };
    const saved = await save.mutateAsync(body);
    await navigate(`/purchase-orders/${saved.id}`);
  });

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to={order ? `/purchase-orders/${order.id}` : '/purchase-orders'}>{t('purchaseOrders.back')}</Link>
      </p>
      <h1 id="page-title">
        {order ? t('purchaseOrders.editTitle', { number: order.number }) : t('purchaseOrders.addTitle')}
      </h1>
      <form noValidate onSubmit={(event) => void submit(event).catch(() => undefined)}>
        {save.error && (
          <p role="alert" className="form-error">
            {errorMessage(t, save.error)}
          </p>
        )}
        <SelectField
          label={t('purchaseOrders.supplier')}
          error={formState.errors.supplierId ? t('errors.required') : fieldIssue(save.error, 'supplierId')?.message}
          {...register('supplierId', { required: true })}
        >
          <option value="">{t('purchaseOrders.chooseSupplier')}</option>
          {(suppliers.data?.suppliers ?? []).map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name} ({supplier.code})
            </option>
          ))}
          {order && !suppliers.data?.suppliers.some((s) => s.id === order.supplier.id) && (
            <option value={order.supplier.id}>{order.supplier.name}</option>
          )}
        </SelectField>
        <DateField
          label={t('purchaseOrders.expectedDate')}
          value={expectedDate}
          onChange={(iso) => setValue('expectedDate', iso)}
        />
        {fieldIssue(save.error, 'expectedDate') && (
          <p className="form-error">{fieldIssue(save.error, 'expectedDate')?.message}</p>
        )}
        <div className="field">
          <label htmlFor="po-notes">{t('purchaseOrders.notes')}</label>
          <textarea id="po-notes" rows={2} maxLength={2000} {...register('notes')} />
        </div>

        <h2 id="lines-title">{t('purchaseOrders.linesTitle')}</h2>
        <div className="no-print">
          <ProductPicker
            onPick={(product) => {
              if (getValues('lines').some((line) => line.productId === product.id)) return;
              lines.append({
                productId: product.id,
                brandName: product.brandName,
                internalCode: product.internalCode,
                productUnitId: '',
                quantity: '1',
                estUnitCost: '',
              });
            }}
          />
          <p>
            <button
              type="button"
              onClick={() => void addSuggestions().catch(() => undefined)}
              disabled={suggest.isPending}
            >
              {t('purchaseOrders.addSuggested')}
            </button>{' '}
            {suggested !== null && (
              <span role="status">
                {suggested === 0
                  ? t('purchaseOrders.nothingToReorder')
                  : t('purchaseOrders.suggestedAdded', { count: suggested })}
              </span>
            )}
            {suggest.error && <span role="alert">{errorMessage(t, suggest.error)}</span>}
          </p>
        </div>
        {lines.fields.length === 0 ? (
          <p className="muted">{t('purchaseOrders.noLines')}</p>
        ) : (
          <table aria-labelledby="lines-title">
            <thead>
              <tr>
                <th scope="col">{t('purchaseOrders.product')}</th>
                <th scope="col">{t('purchaseOrders.unit')}</th>
                <th scope="col">{t('purchaseOrders.quantity')}</th>
                <th scope="col">{t('purchaseOrders.estUnitCost')}</th>
                <th scope="col">
                  <span className="visually-hidden">{t('purchaseOrders.remove')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.fields.map((field, index) => (
                <LineRow key={field.id} form={form} index={index} onRemove={() => lines.remove(index)} />
              ))}
            </tbody>
          </table>
        )}
        <p>
          <button type="submit" className="primary" disabled={save.isPending}>
            {t('purchaseOrders.saveDraft')}
          </button>
        </p>
      </form>
    </section>
  );
}

function LineRow({ form, index, onRemove }: { form: UseFormReturn<OrderForm>; index: number; onRemove: () => void }) {
  const { t, i18n } = useTranslation();
  const { register, control, setValue, formState } = form;
  const line = useWatch({ control, name: `lines.${index}` });
  const units = useUnits(line.productId);
  const purchasable = (units.data ?? []).filter((u) => (u.isPurchasable && u.isActive) || u.id === line.productUnitId);
  const largest = purchasable.filter((u) => u.isPurchasable && u.isActive).at(0);
  useEffect(() => {
    if (line.productUnitId === '' && largest) setValue(`lines.${index}.productUnitId`, largest.id);
  }, [line.productUnitId, largest, index, setValue]);
  const errors = formState.errors.lines?.[index];
  const name = `${line.brandName} (${line.internalCode})`;
  return (
    <tr>
      <td>{name}</td>
      <td>
        <select
          aria-label={t('purchaseOrders.unitOf', { product: name })}
          {...register(`lines.${index}.productUnitId`, { required: true })}
        >
          {line.productUnitId === '' && <option value="">…</option>}
          {purchasable.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unitName(unit, i18n.language)} ({unit.factor})
            </option>
          ))}
        </select>
        {errors?.productUnitId && <p className="form-error">{t('purchaseOrders.noPurchaseUnit')}</p>}
      </td>
      <td>
        <input
          inputMode="numeric"
          aria-label={t('purchaseOrders.quantityOf', { product: name })}
          aria-invalid={errors?.quantity ? true : undefined}
          {...register(`lines.${index}.quantity`, { validate: (v) => WHOLE.test(v.trim()) && Number(v) > 0 })}
        />
        {errors?.quantity && <p className="form-error">{t('purchaseOrders.wholeNumber')}</p>}
      </td>
      <td>
        <input
          inputMode="decimal"
          aria-label={t('purchaseOrders.costOf', { product: name })}
          aria-invalid={errors?.estUnitCost ? true : undefined}
          {...register(`lines.${index}.estUnitCost`, { validate: cost })}
        />
        {errors?.estUnitCost && <p className="form-error">{t('purchaseOrders.costFormat')}</p>}
      </td>
      <td>
        <button type="button" onClick={onRemove} aria-label={t('purchaseOrders.removeLine', { product: name })}>
          {t('purchaseOrders.remove')}
        </button>
      </td>
    </tr>
  );
}

/** Find a product by name, code or barcode and add it as a line. */
function ProductPicker({
  onPick,
}: {
  onPick: (product: { id: string; brandName: string; internalCode: string }) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  return (
    <div className="field">
      <label htmlFor="po-product-search">{t('purchaseOrders.addProduct')}</label>
      <input
        id="po-product-search"
        type="search"
        autoComplete="off"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {search.trim().length >= 2 && (
        <ProductResults
          search={search.trim()}
          onPick={(product) => {
            onPick(product);
            setSearch('');
          }}
        />
      )}
    </div>
  );
}

function ProductResults({
  search,
  onPick,
}: {
  search: string;
  onPick: (product: { id: string; brandName: string; internalCode: string }) => void;
}) {
  const { t } = useTranslation();
  const products = useProducts({ search, status: 'active', pageSize: 8 });
  const found = products.data?.products ?? [];
  if (products.isPending) return null;
  return found.length === 0 ? (
    <p className="muted">{t('purchaseOrders.noProduct')}</p>
  ) : (
    <ul aria-label={t('purchaseOrders.productResults')} className="pick-list">
      {found.map((product) => (
        <li key={product.id}>
          <button type="button" onClick={() => onPick(product)}>
            {product.brandName} ({product.internalCode})
          </button>
        </li>
      ))}
    </ul>
  );
}
