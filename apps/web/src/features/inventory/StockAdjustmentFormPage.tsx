import {
  ADJUSTMENT_DIRECTION,
  ADJUSTMENT_REASONS,
  formatExpiry,
  type AdjustmentReason,
  type BranchLocationEntry,
  type CreateStockAdjustmentBody,
} from '@pms/shared';
import { useEffect } from 'react';
import { useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { FormField } from '../../components/FormField.js';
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
  fieldset,
  fieldStack,
  formActions,
  formAlert,
  formGrid,
  formPanel,
  legend,
  sectionHeading,
} from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { localName, ProductPicker, unitName, useUnits } from '../catalogue/index.js';
import { useCreateStockAdjustment, useLocations, useStockOnHand } from './queries.js';

/** `${lotId}|${locationId}` of stock the branch holds, or `new` for found stock of a batch it has no lot of. */
type Source = '' | 'new' | `${string}|${string}`;

interface LineForm {
  productId: string;
  brandName: string;
  internalCode: string;
  source: Source;
  /** For a new batch only. */
  batchNo: string;
  expiry: string;
  locationId: string;
  productUnitId: string;
  /** Only a correction chooses; the other reasons decide it. */
  direction: 'in' | 'out';
  quantity: string;
}

interface AdjustmentForm {
  reason: AdjustmentReason | '';
  note: string;
  lines: LineForm[];
  approver: string;
  secretKind: 'pin' | 'password';
  secret: string;
  approvalReason: string;
}

const WHOLE = /^\d{1,9}$/;

const directionOf = (reason: AdjustmentReason | '', line: LineForm): 1 | -1 => {
  const fixed = reason === '' ? 0 : ADJUSTMENT_DIRECTION[reason];
  if (fixed !== 0) return fixed;
  return line.direction === 'in' ? 1 : -1;
};

/** `/stock-adjustments/new`: adjust stock with a reason, posted at once; above the user's limit, approved by another. */
export function StockAdjustmentFormPage() {
  const locations = useLocations();
  return <QueryState query={locations}>{(all) => <AdjustmentEditor locations={all} />}</QueryState>;
}

function AdjustmentEditor({ locations }: { locations: BranchLocationEntry[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateStockAdjustment();
  const form = useForm<AdjustmentForm>({
    defaultValues: {
      reason: '',
      note: '',
      lines: [],
      approver: '',
      secretKind: 'pin',
      secret: '',
      approvalReason: '',
    },
  });
  const { register, handleSubmit, formState, control } = form;
  const lines = useFieldArray({ control, name: 'lines' });
  const [reason, secretKind] = useWatch({ control, name: ['reason', 'secretKind'] });
  const failure = create.error;
  const code = failure instanceof ApiError ? failure.code : undefined;
  // Once the server asks for approval (or refused one), the approver types their name and PIN or password here.
  const approving = code === 'APPROVAL_REQUIRED' || code === 'APPROVAL_FAILED';
  const refusal = code === 'APPROVAL_FAILED' ? String((failure as ApiError).details.reason ?? '') : '';
  const usable = locations.filter((l) => l.isActive);
  const defaultLocation = usable.find((l) => l.kind === 'store')?.id ?? usable[0]?.id ?? '';

  const submit = handleSubmit(async (values) => {
    if (values.lines.length === 0) return;
    const body: CreateStockAdjustmentBody = {
      reason: values.reason as AdjustmentReason,
      note: values.note,
      lines: values.lines.map((line) => {
        const quantity = Number(line.quantity) * directionOf(values.reason, line);
        if (line.source === 'new') {
          return {
            batchNo: line.batchNo,
            expiry: line.expiry,
            locationId: line.locationId,
            productUnitId: line.productUnitId,
            quantity,
          };
        }
        const [lotId = '', locationId = ''] = line.source.split('|');
        return { lotId, locationId, productUnitId: line.productUnitId, quantity };
      }),
      ...(approving
        ? {
            approval: {
              username: values.approver,
              [values.secretKind]: values.secret,
              reason: values.approvalReason,
            },
          }
        : {}),
    };
    const saved = await create.mutateAsync(body);
    await navigate(`/stock-adjustments/${saved.id}`);
  });

  const approvalField = (field: string) => (approving ? fieldIssue(failure, field)?.message : undefined);

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/stock-adjustments', label: t('adjustments.back') }}
          title={<span id="page-title">{t('adjustments.addTitle')}</span>}
          description={t('adjustments.postedAtOnce')}
        />
        <form noValidate onSubmit={(event) => void submit(event).catch(() => undefined)}>
          {failure && (
            <p role="alert" className={formAlert}>
              {refusal ? t(`adjustments.refused.${refusal}`) : errorMessage(t, failure)}
            </p>
          )}
          <div className={`${formPanel} flex max-w-3xl flex-col gap-4`}>
            <div className={fieldStack}>
              <SelectField
                label={t('adjustments.reason')}
                error={formState.errors.reason ? t('errors.required') : fieldIssue(failure, 'reason')?.message}
                {...register('reason', { required: true })}
              >
                <option value="">…</option>
                {ADJUSTMENT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {t(`adjustments.reasons.${r}`)}
                  </option>
                ))}
              </SelectField>
              {reason && <p className={fieldHint}>{t(`adjustments.reasonHints.${reason}`)}</p>}
            </div>
            <div className={fieldStack}>
              <label htmlFor="adjustment-note" className={fieldLabel}>
                {t('adjustments.note')}
              </label>
              <Textarea
                id="adjustment-note"
                rows={2}
                maxLength={500}
                aria-invalid={formState.errors.note ? true : undefined}
                {...register('note', { validate: (v) => v.trim().length >= 3 })}
              />
              {formState.errors.note && <p className={fieldError}>{t('adjustments.noteRequired')}</p>}
            </div>
          </div>

          <h2 className={sectionHeading}>{t('adjustments.linesTitle')}</h2>
          <ProductPicker
            onPick={(product, unitId) =>
              lines.append({
                productId: product.id,
                brandName: product.brandName,
                internalCode: product.internalCode,
                source: '',
                batchNo: '',
                expiry: '',
                locationId: defaultLocation,
                productUnitId: unitId ?? '',
                direction: 'out',
                quantity: '1',
              })
            }
          />
          {lines.fields.length === 0 ? (
            <EmptyState message={t('adjustments.noLines')} />
          ) : (
            <Table label={t('adjustments.linesTitle')}>
              <thead>
                <tr>
                  <Th>{t('adjustments.product')}</Th>
                  <Th>{t('adjustments.lot')}</Th>
                  <Th>{t('adjustments.unit')}</Th>
                  <Th>{t('adjustments.quantity')}</Th>
                  <Th>
                    <span className="visually-hidden">{t('adjustments.remove')}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {lines.fields.map((field, index) => (
                  <LineRow
                    key={field.id}
                    form={form}
                    index={index}
                    locations={usable}
                    error={failure}
                    onRemove={() => lines.remove(index)}
                  />
                ))}
              </tbody>
            </Table>
          )}
          {formState.isSubmitted && lines.fields.length === 0 && (
            <p className={`${fieldError} mb-4`}>{t('adjustments.addLine')}</p>
          )}

          {approving && (
            <fieldset className={`${fieldset} max-w-3xl`}>
              <legend className={legend}>{t('adjustments.approvalTitle')}</legend>
              <p className={fieldHint}>{t('adjustments.approvalExplain')}</p>
              <div className={formGrid}>
                <FormField
                  label={t('adjustments.approver')}
                  autoComplete="off"
                  error={formState.errors.approver ? t('errors.required') : approvalField('username')}
                  {...register('approver', { required: approving })}
                />
                <SelectField label={t('adjustments.secretKind')} {...register('secretKind')}>
                  <option value="pin">{t('adjustments.pin')}</option>
                  <option value="password">{t('adjustments.password')}</option>
                </SelectField>
                <FormField
                  type="password"
                  autoComplete="off"
                  inputMode={secretKind === 'pin' ? 'numeric' : undefined}
                  label={t(secretKind === 'pin' ? 'adjustments.approverPin' : 'adjustments.approverPassword')}
                  error={formState.errors.secret ? t('errors.required') : approvalField(secretKind)}
                  {...register('secret', { required: approving })}
                />
                <FormField
                  label={t('adjustments.approvalReason')}
                  error={formState.errors.approvalReason ? t('adjustments.noteRequired') : approvalField('reason')}
                  {...register('approvalReason', { validate: (v) => !approving || v.trim().length >= 3 })}
                />
              </div>
            </fieldset>
          )}
          <div className={formActions}>
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {t(approving ? 'adjustments.postApproved' : 'adjustments.post')}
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
  locations,
  error,
  onRemove,
}: {
  form: UseFormReturn<AdjustmentForm>;
  index: number;
  locations: BranchLocationEntry[];
  error: unknown;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { register, control, formState, setValue } = form;
  const line = useWatch({ control, name: `lines.${index}` });
  const reason = useWatch({ control, name: 'reason' });
  const stock = useStockOnHand(line.productId);
  const units = useUnits(line.productId);
  const active = (units.data ?? []).filter((u) => u.isActive || u.id === line.productUnitId);
  const base = active.find((u) => u.factor === 1);
  useEffect(() => {
    if (line.productUnitId === '' && base) setValue(`lines.${index}.productUnitId`, base.id);
  }, [line.productUnitId, base, index, setValue]);
  const mayAddBatch = reason === 'found' || reason === 'correction';
  const errors = formState.errors.lines?.[index];
  const server = (field: string) => {
    const issue = fieldIssue(error, field);
    return issue && issue.path[2] === index ? issue.message : undefined;
  };
  const name = `${line.brandName} (${line.internalCode})`;
  const lotProblem = server('lotId') ?? server('batchNo') ?? server('locationId') ?? server('mfgDate');
  return (
    <tr>
      <Td>{name}</Td>
      <Td>
        <div className="flex min-w-56 flex-col gap-2">
          {stock.data ? (
            <Select
              aria-label={t('adjustments.lotOf', { product: name })}
              {...register(`lines.${index}.source`, { required: true })}
            >
              <option value="">…</option>
              {stock.data.lots.map((lot) => (
                <option key={`${lot.lotId}|${lot.location.id}`} value={`${lot.lotId}|${lot.location.id}`}>
                  {lot.batchNo} · {formatExpiry({ date: lot.expiryDate, precision: lot.expiryPrecision })} ·{' '}
                  {localName(lot.location, i18n.language)} · {t('adjustments.lotHolds', { count: lot.quantity })}
                  {lot.batchStatus !== 'ok' ? ` · ${t(`stock.states.${lot.batchStatus}`)}` : ''}
                </option>
              ))}
              {mayAddBatch && <option value="new">{t('adjustments.newBatch')}</option>}
            </Select>
          ) : (
            '…'
          )}
          {line.source === 'new' && (
            <div className="grid gap-2 sm:grid-cols-3">
              <Input
                aria-label={t('adjustments.batchNoOf', { product: name })}
                placeholder={t('adjustments.batchNo')}
                {...register(`lines.${index}.batchNo`, { required: line.source === 'new' })}
              />
              <Input
                aria-label={t('adjustments.expiryOf', { product: name })}
                placeholder={t('adjustments.expiryPlaceholder')}
                {...register(`lines.${index}.expiry`, { required: line.source === 'new' })}
              />
              <Select
                aria-label={t('adjustments.locationOf', { product: name })}
                {...register(`lines.${index}.locationId`)}
              >
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {localName(location, i18n.language)}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {(errors?.source || errors?.batchNo || errors?.expiry || lotProblem || server('expiry')) && (
            <p className={fieldError}>{lotProblem ?? server('expiry') ?? t('adjustments.chooseLot')}</p>
          )}
        </div>
      </Td>
      <Td>
        <div className="flex min-w-32 flex-col gap-1">
          {units.data ? (
            <Select
              aria-label={t('adjustments.unitOf', { product: name })}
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
        <div className="flex w-32 flex-col gap-2">
          {reason === 'correction' && (
            <Select
              aria-label={t('adjustments.directionOf', { product: name })}
              {...register(`lines.${index}.direction`)}
            >
              <option value="out">{t('adjustments.directions.out')}</option>
              <option value="in">{t('adjustments.directions.in')}</option>
            </Select>
          )}
          <Input
            inputMode="numeric"
            aria-label={t('adjustments.quantityOf', { product: name })}
            aria-invalid={errors?.quantity || server('quantity') ? true : undefined}
            {...register(`lines.${index}.quantity`, { validate: (v) => WHOLE.test(v.trim()) && Number(v) > 0 })}
          />
          {(errors?.quantity || server('quantity')) && (
            <p className={fieldError}>{server('quantity') ?? t('adjustments.wholeNumber')}</p>
          )}
        </div>
      </Td>
      <Td>
        <Button variant="quiet" onClick={onRemove} aria-label={t('adjustments.removeLine', { product: name })}>
          {t('adjustments.remove')}
        </Button>
      </Td>
    </tr>
  );
}
