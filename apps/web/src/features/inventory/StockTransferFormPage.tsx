import { formatExpiry, type BranchLocationEntry, type SaveStockTransferBody, type StockTransfer } from '@pms/shared';
import { useEffect } from 'react';
import { useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
  fieldHint,
  fieldLabel,
  fieldStack,
  formActions,
  formAlert,
  formGrid,
  formPanel,
  sectionHeading,
} from '../../components/ui/styles.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName, ProductPicker, unitName, useUnits } from '../catalogue/index.js';
import { useLocations, useSaveStockTransfer, useStockOnHand, useStockTransfer } from './queries.js';

interface LineForm {
  productId: string;
  brandName: string;
  internalCode: string;
  /** '' until one of the product's lots at the source is chosen. */
  lotId: string;
  /** '' until the product's units are known: then the unit of the scanned barcode, or the base unit. */
  productUnitId: string;
  quantity: string;
}

interface TransferForm {
  fromLocationId: string;
  toLocationId: string;
  notes: string;
  lines: LineForm[];
}

const WHOLE = /^\d{1,9}$/;

function formValues(transfer: StockTransfer | undefined, locations: readonly BranchLocationEntry[]): TransferForm {
  const active = locations.filter((l) => l.isActive);
  return {
    fromLocationId: transfer?.from.id ?? active.find((l) => l.kind === 'store')?.id ?? '',
    toLocationId: transfer?.to.id ?? active.find((l) => l.kind === 'sellable' && l.isDefault)?.id ?? '',
    notes: transfer?.notes ?? '',
    lines: (transfer?.lines ?? []).map((line) => ({
      productId: line.product.id,
      brandName: line.product.brandName,
      internalCode: line.product.internalCode,
      lotId: line.lot.id,
      productUnitId: line.unit.id,
      quantity: String(line.quantity),
    })),
  };
}

/** `/stock-transfers/new` and `/stock-transfers/:id/edit` (drafts only). */
export function StockTransferFormPage() {
  const { id } = useParams();
  const transfer = useStockTransfer(id);
  const locations = useLocations();
  return (
    <QueryState query={locations}>
      {(all) =>
        id ? (
          <QueryState query={transfer}>
            {(tr) => <TransferEditor key={tr.id} transfer={tr} locations={all} />}
          </QueryState>
        ) : (
          <TransferEditor locations={all} />
        )
      }
    </QueryState>
  );
}

function TransferEditor({ transfer, locations }: { transfer?: StockTransfer; locations: BranchLocationEntry[] }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const navigate = useNavigate();
  const save = useSaveStockTransfer(transfer?.id);
  const form = useForm<TransferForm>({ defaultValues: formValues(transfer, locations) });
  const { register, handleSubmit, formState, control, getValues } = form;
  const lines = useFieldArray({ control, name: 'lines' });
  const [fromId, toId] = useWatch({ control, name: ['fromLocationId', 'toLocationId'] });

  if (transfer && transfer.status !== 'draft') {
    return (
      <PageContainer>
        <p role="alert" className={formAlert}>
          {t('transfers.notDraft')}
        </p>
      </PageContainer>
    );
  }

  const usable = locations.filter((l) => l.isActive);
  const kindOf = (id: string) => locations.find((l) => l.id === id)?.kind;
  const releasing = kindOf(fromId) === 'quarantine' && kindOf(toId) !== 'quarantine';

  const submit = handleSubmit(async (values) => {
    const body: SaveStockTransferBody = {
      fromLocationId: values.fromLocationId,
      toLocationId: values.toLocationId,
      notes: values.notes,
      lines: values.lines.map((line) => ({
        lotId: line.lotId,
        productUnitId: line.productUnitId,
        quantity: Number(line.quantity),
      })),
    };
    const saved = await save.mutateAsync(body);
    await navigate(`/stock-transfers/${saved.id}`);
  });

  const locationOption = (location: BranchLocationEntry) => (
    <option key={location.id} value={location.id}>
      {localName(location, i18n.language)} ({t(`transfers.kinds.${location.kind}`)})
    </option>
  );

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: transfer ? `/stock-transfers/${transfer.id}` : '/stock-transfers', label: t('transfers.back') }}
          title={
            <span id="page-title">
              {transfer ? t('transfers.editTitle', { number: transfer.number }) : t('transfers.addTitle')}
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
            <div className={formGrid}>
              <SelectField
                label={t('transfers.from')}
                error={
                  formState.errors.fromLocationId
                    ? t('errors.required')
                    : fieldIssue(save.error, 'fromLocationId')?.message
                }
                {...register('fromLocationId', { required: true })}
              >
                <option value="">…</option>
                {usable.map(locationOption)}
              </SelectField>
              <SelectField
                label={t('transfers.to')}
                error={
                  formState.errors.toLocationId
                    ? t('transfers.sameLocation')
                    : fieldIssue(save.error, 'toLocationId')?.message
                }
                {...register('toLocationId', { required: true, validate: (to) => to !== getValues('fromLocationId') })}
              >
                <option value="">…</option>
                {usable.map(locationOption)}
              </SelectField>
            </div>
            {releasing && (
              <p className={permissions.includes('batches.block') ? fieldHint : `${formAlert} mb-0`} role="note">
                {t(permissions.includes('batches.block') ? 'transfers.releaseNote' : 'transfers.releaseForbidden')}
              </p>
            )}
            <div className={fieldStack}>
              <label htmlFor="transfer-notes" className={fieldLabel}>
                {t('transfers.notes')}
              </label>
              <Textarea id="transfer-notes" rows={2} maxLength={500} {...register('notes')} />
            </div>
          </div>

          <h2 className={sectionHeading}>{t('transfers.linesTitle')}</h2>
          <ProductPicker
            onPick={(product, unitId) =>
              lines.append({
                productId: product.id,
                brandName: product.brandName,
                internalCode: product.internalCode,
                lotId: '',
                productUnitId: unitId ?? '',
                quantity: '1',
              })
            }
          />
          {lines.fields.length === 0 ? (
            <EmptyState message={t('transfers.noLines')} />
          ) : (
            <Table label={t('transfers.linesTitle')}>
              <thead>
                <tr>
                  <Th>{t('transfers.product')}</Th>
                  <Th>{t('transfers.lot')}</Th>
                  <Th>{t('transfers.unit')}</Th>
                  <Th>{t('transfers.quantity')}</Th>
                  <Th>
                    <span className="visually-hidden">{t('transfers.remove')}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {lines.fields.map((field, index) => (
                  <LineRow
                    key={field.id}
                    form={form}
                    index={index}
                    fromId={fromId}
                    error={save.error}
                    onRemove={() => lines.remove(index)}
                  />
                ))}
              </tbody>
            </Table>
          )}
          <div className={formActions}>
            <Button type="submit" variant="primary" disabled={save.isPending}>
              {t('transfers.saveDraft')}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
  );
}

function LineRow({
  form,
  index,
  fromId,
  error,
  onRemove,
}: {
  form: UseFormReturn<TransferForm>;
  index: number;
  fromId: string;
  error: unknown;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { register, control, formState, setValue } = form;
  const line = useWatch({ control, name: `lines.${index}` });
  const stock = useStockOnHand(line.productId);
  const units = useUnits(line.productId);
  // The product's lots at the source, first to expire first (as the API sends them): what can be moved.
  const lots = (stock.data?.lots ?? []).filter((lot) => lot.location.id === fromId);
  const active = (units.data ?? []).filter((u) => u.isActive || u.id === line.productUnitId);
  const base = active.find((u) => u.factor === 1);
  useEffect(() => {
    if (line.productUnitId === '' && base) setValue(`lines.${index}.productUnitId`, base.id);
  }, [line.productUnitId, base, index, setValue]);
  const errors = formState.errors.lines?.[index];
  const server = (field: string) => {
    const issue = fieldIssue(error, field);
    return issue && issue.path[2] === index ? issue.message : undefined;
  };
  const name = `${line.brandName} (${line.internalCode})`;
  return (
    <tr>
      <Td>{name}</Td>
      <Td>
        <div className="flex min-w-48 flex-col gap-1">
          {stock.data ? (
            lots.length === 0 ? (
              <span className="text-text-muted">{t('transfers.noLotHere')}</span>
            ) : (
              <Select
                aria-label={t('transfers.lotOf', { product: name })}
                {...register(`lines.${index}.lotId`, { required: true })}
              >
                <option value="">…</option>
                {lots.map((lot) => (
                  <option key={lot.lotId} value={lot.lotId}>
                    {lot.batchNo} · {formatExpiry({ date: lot.expiryDate, precision: lot.expiryPrecision })} ·{' '}
                    {t('transfers.lotHolds', { count: lot.quantity })}
                    {lot.batchStatus !== 'ok' ? ` · ${t(`stock.states.${lot.batchStatus}`)}` : ''}
                  </option>
                ))}
              </Select>
            )
          ) : (
            '…'
          )}
          {(errors?.lotId || server('lotId')) && (
            <p className={fieldError}>{server('lotId') ?? t('transfers.chooseLot')}</p>
          )}
        </div>
      </Td>
      <Td>
        <div className="flex min-w-32 flex-col gap-1">
          {units.data ? (
            <Select
              aria-label={t('transfers.unitOf', { product: name })}
              {...register(`lines.${index}.productUnitId`, { required: true })}
            >
              {active.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unitName(unit, i18n.language)} ({unit.factor})
                </option>
              ))}
            </Select>
          ) : (
            '…'
          )}
          {server('productUnitId') && <p className={fieldError}>{server('productUnitId')}</p>}
        </div>
      </Td>
      <Td>
        <div className="flex w-28 flex-col gap-1">
          <Input
            inputMode="numeric"
            aria-label={t('transfers.quantityOf', { product: name })}
            aria-invalid={errors?.quantity || server('quantity') ? true : undefined}
            {...register(`lines.${index}.quantity`, { validate: (v) => WHOLE.test(v.trim()) && Number(v) > 0 })}
          />
          {(errors?.quantity || server('quantity')) && (
            <p className={fieldError}>{server('quantity') ?? t('transfers.wholeNumber')}</p>
          )}
        </div>
      </Td>
      <Td>
        <Button variant="quiet" onClick={onRemove} aria-label={t('transfers.removeLine', { product: name })}>
          {t('transfers.remove')}
        </Button>
      </Td>
    </tr>
  );
}
