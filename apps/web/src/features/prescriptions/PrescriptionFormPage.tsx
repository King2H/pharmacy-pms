import {
  MAX_PRESCRIBED_QUANTITY,
  MAX_PRESCRIPTION_ITEMS,
  MAX_PRESCRIPTION_REFILLS,
  type Patient,
  type Prescriber,
  type Prescription,
  type PrescriptionKind,
  type PrescriptionRequestInput,
} from '@pms/shared';
import { Controller, useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { today } from '../../lib/dates.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import {
  GenericPicker,
  ProductChoicePicker,
  ReferencePicker,
  type ChosenProduct,
  type PickedGeneric,
  type PickedReference,
} from '../catalogue/index.js';
import { PatientPicker, usePatient } from '../patients/index.js';
import { FacilityPicker, PrescriberPicker, usePrescriber, type PickedFacility } from '../prescribers/index.js';
import { usePrescription, useSavePrescription } from './queries.js';

interface ItemForm {
  /** What the prescriber wrote: a generic (any brand may be given) or a brand. */
  medicine: 'generic' | 'product';
  generic: PickedGeneric | null;
  product: ChosenProduct | null;
  quantity: string;
  refills: string;
  dose: string;
  frequency: string;
  duration: string;
  route: PickedReference | null;
  instructions: string;
}

interface RxForm {
  patient: Patient | null;
  prescriber: Prescriber | null;
  facility: PickedFacility | null;
  issueDate: string | null;
  kind: PrescriptionKind;
  serialNumber: string;
  notes: string;
  items: ItemForm[];
}

const WHOLE = /^\d+$/;
const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

const blankItem = (): ItemForm => ({
  medicine: 'generic',
  generic: null,
  product: null,
  quantity: '',
  refills: '0',
  dose: '',
  frequency: '',
  duration: '',
  route: null,
  instructions: '',
});

/** `/prescriptions/new` and `/prescriptions/:id/edit` (patients.manage). */
export function PrescriptionFormPage() {
  const { id } = useParams();
  const prescription = usePrescription(id);
  if (!id) return <PrescriptionEditor />;
  return <QueryState query={prescription}>{(rx) => <LoadedEditor rx={rx} />}</QueryState>;
}

/** A correction starts from the patient and prescriber records as they are now (the pickers show them whole). */
function LoadedEditor({ rx }: { rx: Prescription }) {
  const patient = usePatient(rx.patient.id);
  const prescriber = usePrescriber(rx.prescriber.id);
  return (
    <QueryState query={patient}>
      {(p) => (
        <QueryState query={prescriber}>
          {(pr) => <PrescriptionEditor key={rx.id} rx={rx} patient={p} prescriber={pr} />}
        </QueryState>
      )}
    </QueryState>
  );
}

function defaults(rx?: Prescription, patient?: Patient, prescriber?: Prescriber): RxForm {
  if (!rx) {
    return {
      patient: null,
      prescriber: null,
      facility: null,
      issueDate: today(),
      kind: 'normal',
      serialNumber: '',
      notes: '',
      items: [blankItem()],
    };
  }
  return {
    patient: patient ?? null,
    prescriber: prescriber ?? null,
    facility: rx.facility,
    issueDate: rx.issueDate,
    kind: rx.kind,
    serialNumber: rx.serialNumber ?? '',
    notes: rx.notes ?? '',
    items: rx.items.map((item) => ({
      medicine: item.generic ? 'generic' : 'product',
      generic: item.generic,
      product: item.product,
      quantity: String(item.quantity),
      refills: String(item.refills),
      dose: item.dose ?? '',
      frequency: item.frequency ?? '',
      duration: item.duration ?? '',
      route: item.route,
      instructions: item.instructions ?? '',
    })),
  };
}

function requestOf(form: RxForm): PrescriptionRequestInput {
  const controlled = form.kind === 'controlled';
  return {
    patientId: (form.patient as Patient).id,
    prescriberId: (form.prescriber as Prescriber).id,
    facilityId: form.facility?.id ?? null,
    issueDate: form.issueDate as string,
    kind: form.kind,
    serialNumber: controlled ? form.serialNumber.trim() : null,
    notes: orNull(form.notes),
    items: form.items.map((item) => ({
      genericId: item.medicine === 'generic' ? (item.generic?.id ?? null) : null,
      productId: item.medicine === 'product' ? (item.product?.id ?? null) : null,
      quantity: Number(item.quantity),
      refills: controlled ? 0 : Number(item.refills),
      dose: orNull(item.dose),
      frequency: orNull(item.frequency),
      duration: orNull(item.duration),
      routeId: item.route?.id ?? null,
      instructions: orNull(item.instructions),
    })),
  };
}

function PrescriptionEditor({
  rx,
  patient,
  prescriber,
}: {
  rx?: Prescription;
  patient?: Patient;
  prescriber?: Prescriber;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const save = useSavePrescription(rx?.id);
  const form = useForm<RxForm>({ defaultValues: defaults(rx, patient, prescriber) });
  const { control, register, handleSubmit, setValue, getValues, formState } = form;
  const items = useFieldArray({ control, name: 'items' });
  const kind = useWatch({ control, name: 'kind' });
  const errors = formState.errors;

  const serverIssue = (field: string) => fieldIssue(save.error, field)?.message;
  const taken = save.error instanceof ApiError && save.error.code === 'ALREADY_EXISTS';
  const anyFieldError = save.error instanceof ApiError && (save.error.issues.length > 0 || taken);

  const onSubmit = handleSubmit((values) => {
    save.mutate(requestOf(values), {
      onSuccess: (saved) => void navigate(`/prescriptions/${saved.id}`, { state: { entered: !rx } }),
    });
  });

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to={rx ? `/prescriptions/${rx.id}` : '/prescriptions'}>{t('common.cancel')}</Link>
      </p>
      <h1 id="page-title">
        {rx ? t('prescriptions.correctTitle', { number: rx.number }) : t('prescriptions.addTitle')}
      </h1>
      <form className="product-form" onSubmit={onSubmit} noValidate aria-labelledby="page-title">
        {save.error != null && !anyFieldError && (
          <p role="alert" className="form-error">
            {errorMessage(t, save.error)}
          </p>
        )}
        <fieldset>
          <legend>{t('prescriptions.who')}</legend>
          <Controller
            control={control}
            name="patient"
            rules={{ required: true }}
            render={({ field }) => (
              <PatientPicker
                label={t('prescriptions.patient')}
                value={field.value}
                onChange={field.onChange}
                inputRef={field.ref}
                onBlur={field.onBlur}
                error={errors.patient ? t('prescriptions.choosePatient') : serverIssue('patientId')}
              />
            )}
          />
          <Controller
            control={control}
            name="prescriber"
            rules={{ required: true }}
            render={({ field }) => (
              <PrescriberPicker
                label={t('prescriptions.prescriber')}
                value={field.value}
                onChange={(chosen) => {
                  field.onChange(chosen);
                  // Most prescribers write from one facility: it is filled in, and can be changed.
                  if (chosen?.facility && !getValues('facility')) setValue('facility', chosen.facility);
                }}
                inputRef={field.ref}
                onBlur={field.onBlur}
                error={errors.prescriber ? t('prescriptions.choosePrescriber') : serverIssue('prescriberId')}
              />
            )}
          />
          <Controller
            control={control}
            name="facility"
            render={({ field }) => (
              <FacilityPicker
                label={t('prescriptions.facility')}
                value={field.value}
                onChange={field.onChange}
                clearable
                error={serverIssue('facilityId')}
              />
            )}
          />
        </fieldset>

        <fieldset>
          <legend>{t('prescriptions.paper')}</legend>
          <div className="field">
            <Controller
              control={control}
              name="issueDate"
              rules={{ validate: (value) => value !== null && value <= today() }}
              render={({ field }) => (
                <DateField label={t('prescriptions.issueDate')} value={field.value} onChange={field.onChange} />
              )}
            />
            {(errors.issueDate || serverIssue('issueDate')) && (
              <p className="field-error">
                {errors.issueDate ? t('prescriptions.issueDateHint') : serverIssue('issueDate')}
              </p>
            )}
          </div>
          <fieldset className="choice">
            <legend>{t('prescriptions.kind')}</legend>
            {(['normal', 'controlled'] as const).map((value) => (
              <label key={value}>
                <input type="radio" value={value} {...register('kind')} /> {t(`prescriptions.kinds.${value}`)}
              </label>
            ))}
          </fieldset>
          {kind === 'controlled' && (
            <FormField
              label={t('prescriptions.serialNumber')}
              hint={t('prescriptions.serialHint')}
              autoComplete="off"
              error={
                errors.serialNumber
                  ? t('prescriptions.serialNeeded')
                  : taken
                    ? t('prescriptions.serialTaken', { number: String((save.error as ApiError).details.number) })
                    : serverIssue('serialNumber')
              }
              {...register('serialNumber', {
                validate: (value, values) => values.kind !== 'controlled' || value.trim() !== '',
              })}
            />
          )}
          <div className="field">
            <label htmlFor="rx-notes">{t('prescriptions.notes')}</label>
            <textarea id="rx-notes" rows={2} maxLength={1000} {...register('notes')} />
          </div>
        </fieldset>

        <h2 id="items-title">{t('prescriptions.itemsTitle')}</h2>
        {items.fields.map((field, index) => (
          <ItemFields
            key={field.id}
            form={form}
            index={index}
            controlled={kind === 'controlled'}
            serverIssue={(name) => itemIssue(save.error, index, name)}
            onRemove={items.fields.length > 1 ? () => items.remove(index) : undefined}
          />
        ))}
        {items.fields.length < MAX_PRESCRIPTION_ITEMS && (
          <p>
            <button type="button" onClick={() => items.append(blankItem())}>
              {t('prescriptions.addItem')}
            </button>
          </p>
        )}
        <p>
          <button type="submit" className="primary" disabled={save.isPending}>
            {rx ? t('common.save') : t('prescriptions.enter')}
          </button>
        </p>
      </form>
    </section>
  );
}

/** The server's objection to one field of one item (`items.2.productId`). */
function itemIssue(error: unknown, index: number, field: string): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.issues.find((issue) => issue.path[2] === index && issue.path[3] === field)?.message;
}

function ItemFields({
  form,
  index,
  controlled,
  serverIssue,
  onRemove,
}: {
  form: UseFormReturn<RxForm>;
  index: number;
  controlled: boolean;
  serverIssue: (field: string) => string | undefined;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const { control, register, formState } = form;
  const medicine = useWatch({ control, name: `items.${index}.medicine` });
  const errors = formState.errors.items?.[index];
  const label = t('prescriptions.itemN', { n: index + 1 });
  return (
    <fieldset className="rx-item">
      <legend>{label}</legend>
      <fieldset className="choice">
        <legend>{t('prescriptions.prescribedAs')}</legend>
        {(['generic', 'product'] as const).map((value) => (
          <label key={value}>
            <input type="radio" value={value} {...register(`items.${index}.medicine`)} />{' '}
            {t(`prescriptions.prescribedAsOptions.${value}`)}
          </label>
        ))}
      </fieldset>
      {medicine === 'generic' ? (
        <Controller
          control={control}
          name={`items.${index}.generic`}
          rules={{ validate: (value, values) => values.items[index]?.medicine !== 'generic' || value !== null }}
          render={({ field }) => (
            <GenericPicker
              label={t('prescriptions.generic')}
              value={field.value}
              onChange={field.onChange}
              inputRef={field.ref}
              onBlur={field.onBlur}
              error={errors?.generic ? t('prescriptions.chooseMedicine') : serverIssue('genericId')}
            />
          )}
        />
      ) : (
        <Controller
          control={control}
          name={`items.${index}.product`}
          rules={{ validate: (value, values) => values.items[index]?.medicine !== 'product' || value !== null }}
          render={({ field }) => (
            <ProductChoicePicker
              label={t('prescriptions.product')}
              value={field.value}
              onChange={field.onChange}
              inputRef={field.ref}
              onBlur={field.onBlur}
              error={errors?.product ? t('prescriptions.chooseMedicine') : serverIssue('productId')}
            />
          )}
        />
      )}
      <FormField
        label={t('prescriptions.quantity')}
        hint={t('prescriptions.quantityHint')}
        inputMode="numeric"
        autoComplete="off"
        error={errors?.quantity ? t('prescriptions.quantityHint') : serverIssue('quantity')}
        {...register(`items.${index}.quantity`, {
          validate: (value) =>
            WHOLE.test(value.trim()) && Number(value) >= 1 && Number(value) <= MAX_PRESCRIBED_QUANTITY,
        })}
      />
      {!controlled && (
        <FormField
          label={t('prescriptions.refills')}
          hint={t('prescriptions.refillsHint')}
          inputMode="numeric"
          autoComplete="off"
          error={errors?.refills ? t('prescriptions.refillsHint') : serverIssue('refills')}
          {...register(`items.${index}.refills`, {
            validate: (value, values) =>
              values.kind === 'controlled' || (WHOLE.test(value.trim()) && Number(value) <= MAX_PRESCRIPTION_REFILLS),
          })}
        />
      )}
      <FormField label={t('prescriptions.dose')} autoComplete="off" {...register(`items.${index}.dose`)} />
      <FormField label={t('prescriptions.frequency')} autoComplete="off" {...register(`items.${index}.frequency`)} />
      <FormField label={t('prescriptions.duration')} autoComplete="off" {...register(`items.${index}.duration`)} />
      <Controller
        control={control}
        name={`items.${index}.route`}
        render={({ field }) => (
          <ReferencePicker
            kind="routes"
            label={t('prescriptions.route')}
            value={field.value}
            onChange={field.onChange}
            error={serverIssue('routeId')}
          />
        )}
      />
      <FormField
        label={t('prescriptions.instructions')}
        autoComplete="off"
        {...register(`items.${index}.instructions`)}
      />
      {onRemove && (
        <p className="rx-item-actions">
          <button type="button" onClick={onRemove}>
            {t('prescriptions.removeItem', { item: label })}
          </button>
        </p>
      )}
    </fieldset>
  );
}
