import { formatExpiry, type BranchLocationEntry, type SaveStockTransferBody, type StockTransfer } from '@pms/shared';
import { useEffect } from 'react';
import { useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    return <p role="alert">{t('transfers.notDraft')}</p>;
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
    <section aria-labelledby="page-title">
      <p>
        <Link to={transfer ? `/stock-transfers/${transfer.id}` : '/stock-transfers'}>{t('transfers.back')}</Link>
      </p>
      <h1 id="page-title">
        {transfer ? t('transfers.editTitle', { number: transfer.number }) : t('transfers.addTitle')}
      </h1>
      <form noValidate onSubmit={(event) => void submit(event).catch(() => undefined)}>
        {save.error && (
          <p role="alert" className="form-error">
            {errorMessage(t, save.error)}
          </p>
        )}
        <SelectField
          label={t('transfers.from')}
          error={
            formState.errors.fromLocationId ? t('errors.required') : fieldIssue(save.error, 'fromLocationId')?.message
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
        {releasing && (
          <p className={permissions.includes('batches.block') ? 'muted' : 'form-error'} role="note">
            {t(permissions.includes('batches.block') ? 'transfers.releaseNote' : 'transfers.releaseForbidden')}
          </p>
        )}
        <div className="field">
          <label htmlFor="transfer-notes">{t('transfers.notes')}</label>
          <textarea id="transfer-notes" rows={2} maxLength={500} {...register('notes')} />
        </div>

        <h2 id="lines-title">{t('transfers.linesTitle')}</h2>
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
          <p className="muted">{t('transfers.noLines')}</p>
        ) : (
          <table aria-labelledby="lines-title">
            <thead>
              <tr>
                <th scope="col">{t('transfers.product')}</th>
                <th scope="col">{t('transfers.lot')}</th>
                <th scope="col">{t('transfers.unit')}</th>
                <th scope="col">{t('transfers.quantity')}</th>
                <th scope="col">
                  <span className="visually-hidden">{t('transfers.remove')}</span>
                </th>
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
          </table>
        )}
        <p>
          <button type="submit" className="primary" disabled={save.isPending}>
            {t('transfers.saveDraft')}
          </button>
        </p>
      </form>
    </section>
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
      <td>{name}</td>
      <td>
        {stock.data ? (
          lots.length === 0 ? (
            <span className="muted">{t('transfers.noLotHere')}</span>
          ) : (
            <select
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
            </select>
          )
        ) : (
          '…'
        )}
        {(errors?.lotId || server('lotId')) && (
          <p className="form-error">{server('lotId') ?? t('transfers.chooseLot')}</p>
        )}
      </td>
      <td>
        {units.data ? (
          <select
            aria-label={t('transfers.unitOf', { product: name })}
            {...register(`lines.${index}.productUnitId`, { required: true })}
          >
            {active.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unitName(unit, i18n.language)} ({unit.factor})
              </option>
            ))}
          </select>
        ) : (
          '…'
        )}
        {server('productUnitId') && <p className="form-error">{server('productUnitId')}</p>}
      </td>
      <td>
        <input
          inputMode="numeric"
          aria-label={t('transfers.quantityOf', { product: name })}
          aria-invalid={errors?.quantity || server('quantity') ? true : undefined}
          {...register(`lines.${index}.quantity`, { validate: (v) => WHOLE.test(v.trim()) && Number(v) > 0 })}
        />
        {(errors?.quantity || server('quantity')) && (
          <p className="form-error">{server('quantity') ?? t('transfers.wholeNumber')}</p>
        )}
      </td>
      <td>
        <button type="button" onClick={onRemove} aria-label={t('transfers.removeLine', { product: name })}>
          {t('transfers.remove')}
        </button>
      </td>
    </tr>
  );
}
