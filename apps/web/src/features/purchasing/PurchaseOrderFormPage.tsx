import { UNIT_COST_PATTERN, type CreatePurchaseOrderRequest, type PurchaseOrder } from '@pms/shared';
import { useEffect, useState } from 'react';
import { Controller, useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  EmptyState,
  Input,
  PageContainer,
  PageHeader,
  Select,
  Table,
  Td,
  Textarea,
  Th,
} from '../../components/ui/index.js';
import {
  fieldError,
  fieldLabel,
  fieldStack,
  formActions,
  formAlert,
  formPanel,
  sectionHeading,
} from '../../components/ui/styles.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { ProductPicker, unitName, useUnits } from '../catalogue/index.js';
import { SupplierPicker, type PickedSupplier } from '../suppliers/index.js';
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
  supplier: PickedSupplier | null;
  expectedDate: string | null;
  notes: string;
  lines: LineForm[];
}

const WHOLE = /^\d{1,9}$/;
const cost = (value: string) => value.trim() === '' || (UNIT_COST_PATTERN.test(value.trim()) && !value.includes('-'));

function formValues(order?: PurchaseOrder): OrderForm {
  return {
    supplier: order?.supplier ?? null,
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
  const form = useForm<OrderForm>({ defaultValues: formValues(order) });
  const { register, handleSubmit, formState, control, setValue, getValues } = form;
  const expectedDate = useWatch({ control, name: 'expectedDate' });
  const lines = useFieldArray({ control, name: 'lines' });
  const suggest = useReorderSuggestions();
  const [suggested, setSuggested] = useState<number | null>(null);

  if (order && order.status !== 'draft') {
    return (
      <PageContainer>
        <p role="alert" className={formAlert}>
          {t('purchaseOrders.notDraft')}
        </p>
      </PageContainer>
    );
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
      supplierId: (values.supplier as PickedSupplier).id,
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: order ? `/purchase-orders/${order.id}` : '/purchase-orders', label: t('purchaseOrders.back') }}
          title={
            <span id="page-title">
              {order ? t('purchaseOrders.editTitle', { number: order.number }) : t('purchaseOrders.addTitle')}
            </span>
          }
        />
        <form noValidate onSubmit={(event) => void submit(event).catch(() => undefined)}>
          {save.error && (
            <p role="alert" className={formAlert}>
              {errorMessage(t, save.error)}
            </p>
          )}
          <div className={`${formPanel} flex max-w-3xl flex-col gap-4`}>
            <Controller
              control={control}
              name="supplier"
              rules={{ required: true }}
              render={({ field }) => (
                <SupplierPicker
                  label={t('purchaseOrders.supplier')}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  inputRef={field.ref}
                  error={
                    formState.errors.supplier ? t('errors.required') : fieldIssue(save.error, 'supplierId')?.message
                  }
                />
              )}
            />
            <div>
              <DateField
                label={t('purchaseOrders.expectedDate')}
                value={expectedDate}
                onChange={(iso) => setValue('expectedDate', iso)}
              />
              {fieldIssue(save.error, 'expectedDate') && (
                <p className={fieldError}>{fieldIssue(save.error, 'expectedDate')?.message}</p>
              )}
            </div>
            <div className={fieldStack}>
              <label htmlFor="po-notes" className={fieldLabel}>
                {t('purchaseOrders.notes')}
              </label>
              <Textarea id="po-notes" rows={2} maxLength={2000} {...register('notes')} />
            </div>
          </div>

          <h2 id="lines-title" className={sectionHeading}>
            {t('purchaseOrders.linesTitle')}
          </h2>
          <div className="no-print">
            <ProductPicker
              onPick={(product, unitId) => {
                if (getValues('lines').some((line) => line.productId === product.id)) return;
                lines.append({
                  productId: product.id,
                  brandName: product.brandName,
                  internalCode: product.internalCode,
                  productUnitId: unitId ?? '',
                  quantity: '1',
                  estUnitCost: '',
                });
              }}
            />
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-3 text-body">
            <Button onClick={() => void addSuggestions().catch(() => undefined)} disabled={suggest.isPending}>
              {t('purchaseOrders.addSuggested')}
            </Button>
            {suggested !== null && (
              <span role="status" className="text-text-muted">
                {suggested === 0
                  ? t('purchaseOrders.nothingToReorder')
                  : t('purchaseOrders.suggestedAdded', { count: suggested })}
              </span>
            )}
            {suggest.error && (
              <span role="alert" className="font-medium text-danger">
                {errorMessage(t, suggest.error)}
              </span>
            )}
          </div>
          {lines.fields.length === 0 ? (
            <EmptyState message={t('purchaseOrders.noLines')} />
          ) : (
            <Table label={t('purchaseOrders.linesTitle')}>
              <thead>
                <tr>
                  <Th>{t('purchaseOrders.product')}</Th>
                  <Th>{t('purchaseOrders.unit')}</Th>
                  <Th>{t('purchaseOrders.quantity')}</Th>
                  <Th>{t('purchaseOrders.estUnitCost')}</Th>
                  <Th>
                    <span className="visually-hidden">{t('purchaseOrders.remove')}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {lines.fields.map((field, index) => (
                  <LineRow key={field.id} form={form} index={index} onRemove={() => lines.remove(index)} />
                ))}
              </tbody>
            </Table>
          )}
          <div className={formActions}>
            <Button type="submit" variant="primary" disabled={save.isPending}>
              {t('purchaseOrders.saveDraft')}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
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
      <Td>{name}</Td>
      <Td>
        <div className="flex min-w-32 flex-col gap-1">
          {/* Mounted once the units are known, so the select starts on the line's unit (a scanned pack's). */}
          {units.data ? (
            <Select
              aria-label={t('purchaseOrders.unitOf', { product: name })}
              {...register(`lines.${index}.productUnitId`, { required: true })}
            >
              {line.productUnitId === '' && <option value="">…</option>}
              {purchasable.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unitName(unit, i18n.language)} ({unit.factor})
                </option>
              ))}
            </Select>
          ) : (
            '…'
          )}
          {errors?.productUnitId && <p className={fieldError}>{t('purchaseOrders.noPurchaseUnit')}</p>}
        </div>
      </Td>
      <Td>
        <div className="flex w-28 flex-col gap-1">
          <Input
            inputMode="numeric"
            aria-label={t('purchaseOrders.quantityOf', { product: name })}
            aria-invalid={errors?.quantity ? true : undefined}
            {...register(`lines.${index}.quantity`, { validate: (v) => WHOLE.test(v.trim()) && Number(v) > 0 })}
          />
          {errors?.quantity && <p className={fieldError}>{t('purchaseOrders.wholeNumber')}</p>}
        </div>
      </Td>
      <Td>
        <div className="flex w-36 flex-col gap-1">
          <Input
            inputMode="decimal"
            aria-label={t('purchaseOrders.costOf', { product: name })}
            aria-invalid={errors?.estUnitCost ? true : undefined}
            {...register(`lines.${index}.estUnitCost`, { validate: cost })}
          />
          {errors?.estUnitCost && <p className={fieldError}>{t('purchaseOrders.costFormat')}</p>}
        </div>
      </Td>
      <Td>
        <Button variant="quiet" onClick={onRemove} aria-label={t('purchaseOrders.removeLine', { product: name })}>
          {t('purchaseOrders.remove')}
        </Button>
      </Td>
    </tr>
  );
}
