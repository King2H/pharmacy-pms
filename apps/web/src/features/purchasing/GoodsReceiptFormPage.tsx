import {
  BATCH_NO_PATTERN,
  formatExpiry,
  parseExpiry,
  AMOUNT_PATTERN,
  UNIT_COST_PATTERN,
  type BranchLocationEntry,
  type CreateGoodsReceiptBody,
  type GoodsReceipt,
  type PurchaseOrder,
} from '@pms/shared';
import { useEffect } from 'react';
import { useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { DateField } from '../../components/DateField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { localName, ProductPicker, unitName, useUnits } from '../catalogue/index.js';
import { useSuppliers } from '../suppliers/index.js';
import { useLocations } from '../inventory/index.js';
import { useGoodsReceipt, usePurchaseOrder, useSaveGoodsReceipt } from './queries.js';

interface LineForm {
  productId: string;
  brandName: string;
  internalCode: string;
  purchaseOrderLineId: string | null;
  /** '' until the product's units are known: then its largest purchasable unit. */
  productUnitId: string;
  batchNo: string;
  mfgDate: string | null;
  expiry: string;
  paidQty: string;
  bonusQty: string;
  unitCost: string;
  locationId: string;
}

interface ReceiptForm {
  supplierId: string;
  supplierInvoiceNo: string;
  invoiceDate: string | null;
  invoiceTaxAmount: string;
  notes: string;
  lines: LineForm[];
}

const WHOLE = /^\d{1,9}$/;
const cost = (value: string) => UNIT_COST_PATTERN.test(value.trim()) && !value.includes('-');
const amount = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.includes('-');

function fromReceipt(receipt: GoodsReceipt): ReceiptForm {
  return {
    supplierId: receipt.supplier.id,
    supplierInvoiceNo: receipt.supplierInvoiceNo ?? '',
    invoiceDate: receipt.invoiceDate,
    invoiceTaxAmount: receipt.invoiceTaxAmount,
    notes: receipt.notes ?? '',
    lines: receipt.lines.map((line) => ({
      productId: line.productId,
      brandName: line.brandName,
      internalCode: line.internalCode,
      purchaseOrderLineId: line.purchaseOrderLineId,
      productUnitId: line.productUnitId,
      batchNo: line.batchNo,
      mfgDate: line.mfgDate,
      expiry: formatExpiry({ date: line.expiryDate, precision: line.expiryPrecision }),
      paidQty: String(line.paidQty),
      bonusQty: String(line.bonusQty),
      unitCost: line.unitCost,
      locationId: line.location.id,
    })),
  };
}

/** What is still to come on the order, line by line, in its own unit and at its expected cost. */
function fromOrder(order: PurchaseOrder, locationId: string): ReceiptForm {
  return {
    supplierId: order.supplier.id,
    supplierInvoiceNo: '',
    invoiceDate: null,
    invoiceTaxAmount: '0',
    notes: '',
    lines: order.lines
      .filter((line) => line.receivedBaseQty < line.quantity * line.factor)
      .map((line) => ({
        productId: line.productId,
        brandName: line.brandName,
        internalCode: line.internalCode,
        purchaseOrderLineId: line.id,
        productUnitId: line.productUnitId,
        batchNo: '',
        mfgDate: null,
        expiry: '',
        paidQty: String(Math.ceil((line.quantity * line.factor - line.receivedBaseQty) / line.factor)),
        bonusQty: '0',
        unitCost: line.estUnitCost ?? '',
        locationId,
      })),
  };
}

const defaultLocation = (locations: readonly BranchLocationEntry[]) =>
  (locations.find((l) => l.isActive && l.kind === 'sellable' && l.isDefault) ?? locations.find((l) => l.isActive))
    ?.id ?? '';

/** `/goods-receipts/new` (`?order=` receives against an order) and `/goods-receipts/:id/edit` (drafts only). */
export function GoodsReceiptFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const orderId = params.get('order') ?? undefined;
  const receipt = useGoodsReceipt(id);
  const order = usePurchaseOrder(id ? undefined : orderId);
  const locations = useLocations();
  return (
    <QueryState query={locations}>
      {(places) =>
        id ? (
          <QueryState query={receipt}>{(r) => <ReceiptEditor key={r.id} receipt={r} locations={places} />}</QueryState>
        ) : orderId ? (
          <QueryState query={order}>{(o) => <ReceiptEditor key={o.id} order={o} locations={places} />}</QueryState>
        ) : (
          <ReceiptEditor locations={places} />
        )
      }
    </QueryState>
  );
}

function ReceiptEditor({
  receipt,
  order,
  locations,
}: {
  receipt?: GoodsReceipt;
  order?: PurchaseOrder;
  locations: BranchLocationEntry[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const save = useSaveGoodsReceipt(receipt?.id);
  const suppliers = useSuppliers({ status: 'active', pageSize: 200 });
  const place = defaultLocation(locations);
  const form = useForm<ReceiptForm>({
    defaultValues: receipt
      ? fromReceipt(receipt)
      : order
        ? fromOrder(order, place)
        : { supplierId: '', supplierInvoiceNo: '', invoiceDate: null, invoiceTaxAmount: '0', notes: '', lines: [] },
  });
  const { register, handleSubmit, formState, control, setValue } = form;
  const invoiceDate = useWatch({ control, name: 'invoiceDate' });
  const lines = useFieldArray({ control, name: 'lines' });
  const purchaseOrder = receipt?.purchaseOrder ?? (order ? { id: order.id, number: order.number } : null);
  // Against an order, the supplier is the order's.
  const lockedSupplier = purchaseOrder ? (receipt?.supplier ?? order?.supplier) : undefined;

  if (receipt && receipt.status !== 'draft') return <p role="alert">{t('goodsReceipts.notDraft')}</p>;

  const submit = handleSubmit(async (values) => {
    const body: CreateGoodsReceiptBody = {
      supplierId: lockedSupplier?.id ?? values.supplierId,
      purchaseOrderId: purchaseOrder?.id ?? null,
      supplierInvoiceNo: values.supplierInvoiceNo.trim() || null,
      invoiceDate: values.invoiceDate,
      invoiceTaxAmount: values.invoiceTaxAmount.trim() || '0',
      notes: values.notes.trim() || null,
      lines: values.lines.map((line) => ({
        purchaseOrderLineId: line.purchaseOrderLineId,
        productUnitId: line.productUnitId,
        batchNo: line.batchNo.trim().toUpperCase(),
        mfgDate: line.mfgDate,
        expiry: line.expiry.trim(),
        paidQty: Number(line.paidQty),
        bonusQty: Number(line.bonusQty || '0'),
        unitCost: line.unitCost.trim(),
        locationId: line.locationId,
      })),
    };
    const saved = await save.mutateAsync(body);
    await navigate(`/goods-receipts/${saved.id}`);
  });

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to={receipt ? `/goods-receipts/${receipt.id}` : '/goods-receipts'}>{t('goodsReceipts.back')}</Link>
      </p>
      <h1 id="page-title">
        {receipt ? t('goodsReceipts.editTitle', { number: receipt.number }) : t('goodsReceipts.addTitle')}
      </h1>
      {purchaseOrder && <p>{t('goodsReceipts.againstOrder', { number: purchaseOrder.number })}</p>}
      <form noValidate onSubmit={(event) => void submit(event).catch(() => undefined)}>
        {save.error && (
          <p role="alert" className="form-error">
            {errorMessage(t, save.error)}
          </p>
        )}
        {lockedSupplier ? (
          <dl className="details">
            <div>
              <dt>{t('goodsReceipts.supplier')}</dt>
              <dd>
                {lockedSupplier.name} ({lockedSupplier.code})
              </dd>
            </div>
          </dl>
        ) : (
          <SelectField
            label={t('goodsReceipts.supplier')}
            error={formState.errors.supplierId ? t('errors.required') : fieldIssue(save.error, 'supplierId')?.message}
            {...register('supplierId', { required: true })}
          >
            <option value="">{t('purchaseOrders.chooseSupplier')}</option>
            {(suppliers.data?.suppliers ?? []).map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name} ({supplier.code})
              </option>
            ))}
          </SelectField>
        )}
        <div className="field">
          <label htmlFor="grn-invoice">{t('goodsReceipts.invoiceNo')}</label>
          <input id="grn-invoice" maxLength={40} autoComplete="off" {...register('supplierInvoiceNo')} />
        </div>
        <DateField
          label={t('goodsReceipts.invoiceDate')}
          value={invoiceDate}
          onChange={(iso) => setValue('invoiceDate', iso)}
        />
        <FormField
          label={t('goodsReceipts.invoiceTax')}
          hint={t('goodsReceipts.invoiceTaxHint')}
          inputMode="decimal"
          autoComplete="off"
          error={
            formState.errors.invoiceTaxAmount || fieldIssue(save.error, 'invoiceTaxAmount')
              ? t('goodsReceipts.invoiceTaxInvalid')
              : undefined
          }
          {...register('invoiceTaxAmount', { validate: (value) => value.trim() === '' || amount(value) })}
        />
        <div className="field">
          <label htmlFor="grn-notes">{t('goodsReceipts.notes')}</label>
          <textarea id="grn-notes" rows={2} maxLength={2000} {...register('notes')} />
        </div>

        <h2 id="lines-title">{t('goodsReceipts.linesTitle')}</h2>
        <ProductPicker
          onPick={(product, unitId) =>
            lines.append({
              productId: product.id,
              brandName: product.brandName,
              internalCode: product.internalCode,
              purchaseOrderLineId: null,
              productUnitId: unitId ?? '',
              batchNo: '',
              mfgDate: null,
              expiry: '',
              paidQty: '1',
              bonusQty: '0',
              unitCost: '',
              locationId: place,
            })
          }
        />
        {lines.fields.length === 0 ? (
          <p className="muted">{t('goodsReceipts.noLines')}</p>
        ) : (
          <div className="table-scroll">
            <table aria-labelledby="lines-title">
              <thead>
                <tr>
                  <th scope="col">{t('purchaseOrders.product')}</th>
                  <th scope="col">{t('purchaseOrders.unit')}</th>
                  <th scope="col">{t('goodsReceipts.batch')}</th>
                  <th scope="col">{t('goodsReceipts.expiry')}</th>
                  <th scope="col">{t('goodsReceipts.mfgDate')}</th>
                  <th scope="col">{t('goodsReceipts.paidQty')}</th>
                  <th scope="col">{t('goodsReceipts.bonusQty')}</th>
                  <th scope="col">{t('goodsReceipts.unitCost')}</th>
                  <th scope="col">{t('goodsReceipts.location')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('purchaseOrders.remove')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.fields.map((field, index) => (
                  <LineRow
                    key={field.id}
                    form={form}
                    index={index}
                    locations={locations}
                    serverError={save.error}
                    onRemove={() => lines.remove(index)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p>
          <button type="submit" className="primary" disabled={save.isPending}>
            {t('goodsReceipts.saveDraft')}
          </button>
        </p>
      </form>
    </section>
  );
}

/** The server's objection to one field of one line. */
function lineIssue(error: unknown, index: number, field: string) {
  return error instanceof ApiError
    ? error.issues.find((issue) => issue.path[2] === index && issue.path[3] === field)
    : undefined;
}

function LineRow({
  form,
  index,
  locations,
  serverError,
  onRemove,
}: {
  form: UseFormReturn<ReceiptForm>;
  index: number;
  locations: BranchLocationEntry[];
  serverError: unknown;
  onRemove: () => void;
}) {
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
  const problem = (field: keyof LineForm, message: string) => {
    const server = lineIssue(serverError, index, field);
    return errors?.[field] ? message : server ? server.message : undefined;
  };
  const shown = (field: keyof LineForm, message: string) => {
    const text = problem(field, message);
    return text ? <p className="form-error">{text}</p> : null;
  };
  return (
    <tr>
      <td>{name}</td>
      <td>
        {/* Mounted once the units are known, so the select starts on the line's unit (a scanned pack's). */}
        {units.data ? (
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
        ) : (
          '…'
        )}
        {shown('productUnitId', t('purchaseOrders.noPurchaseUnit'))}
      </td>
      <td>
        <input
          aria-label={t('goodsReceipts.batchOf', { product: name })}
          autoComplete="off"
          maxLength={40}
          {...register(`lines.${index}.batchNo`, {
            validate: (v) => BATCH_NO_PATTERN.test(v.trim().toUpperCase()),
          })}
        />
        {shown('batchNo', t('goodsReceipts.batchFormat'))}
      </td>
      <td>
        <input
          aria-label={t('goodsReceipts.expiryOf', { product: name })}
          placeholder="2027-03-15 · 03/2027"
          autoComplete="off"
          {...register(`lines.${index}.expiry`, { validate: (v) => parseExpiry(v) !== null })}
        />
        {shown('expiry', t('goodsReceipts.expiryFormat'))}
      </td>
      <td>
        <input
          type="date"
          aria-label={t('goodsReceipts.mfgDateOf', { product: name })}
          value={line.mfgDate ?? ''}
          onChange={(event) => setValue(`lines.${index}.mfgDate`, event.target.value || null)}
        />
      </td>
      <td>
        <input
          inputMode="numeric"
          aria-label={t('goodsReceipts.paidQtyOf', { product: name })}
          {...register(`lines.${index}.paidQty`, {
            validate: (v, all) => WHOLE.test(v.trim()) && Number(v) + Number(all.lines[index]?.bonusQty || '0') > 0,
          })}
        />
        {shown('paidQty', t('goodsReceipts.quantityFormat'))}
      </td>
      <td>
        <input
          inputMode="numeric"
          aria-label={t('goodsReceipts.bonusQtyOf', { product: name })}
          {...register(`lines.${index}.bonusQty`, { validate: (v) => v.trim() === '' || WHOLE.test(v.trim()) })}
        />
        {shown('bonusQty', t('purchaseOrders.wholeNumber'))}
      </td>
      <td>
        <input
          inputMode="decimal"
          aria-label={t('goodsReceipts.unitCostOf', { product: name })}
          {...register(`lines.${index}.unitCost`, { validate: cost })}
        />
        {shown('unitCost', t('purchaseOrders.costFormat'))}
      </td>
      <td>
        <select
          aria-label={t('goodsReceipts.locationOf', { product: name })}
          {...register(`lines.${index}.locationId`, { required: true })}
        >
          {locations
            .filter((location) => location.isActive || location.id === line.locationId)
            .map((location) => (
              <option key={location.id} value={location.id}>
                {localName(location, i18n.language)}
              </option>
            ))}
        </select>
        {shown('locationId', t('errors.required'))}
      </td>
      <td>
        <button type="button" onClick={onRemove} aria-label={t('purchaseOrders.removeLine', { product: name })}>
          {t('purchaseOrders.remove')}
        </button>
      </td>
    </tr>
  );
}
