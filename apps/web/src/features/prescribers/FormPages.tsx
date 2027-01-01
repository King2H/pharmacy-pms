import {
  FACILITY_KINDS,
  PHONE_PATTERN,
  PRESCRIBER_PROFESSIONS,
  type Facility,
  type FacilityKind,
  type Prescriber,
  type PrescriberProfession,
} from '@pms/shared';
import type { ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { Button, Checkbox, PageContainer, PageHeader } from '../../components/ui/index.js';
import { fieldset, formAlert, legend } from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { FacilityPicker, type PickedFacility } from './pickers.js';
import { useFacility, usePrescriber, useSaveFacility, useSavePrescriber } from './queries.js';

const isPhone = (value: string) => value.trim() === '' || PHONE_PATTERN.test(value.trim().replace(/\s+/g, ' '));
const orNull = (value: string) => (value.trim() === '' ? null : value.trim());
const notBlank = (value: string) => value.trim() !== '';

/** What both forms share: the cancel link, the title, a request error not tied to a field, the submit button. */
function FormFrame({
  back,
  title,
  error,
  fieldError,
  pending,
  submit,
  onSubmit,
  children,
}: {
  back: string;
  title: string;
  error: unknown;
  fieldError: boolean;
  pending: boolean;
  submit: string;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader back={{ to: back, label: t('common.cancel') }} title={<span id="page-title">{title}</span>} />
        <form className="flex max-w-2xl flex-col gap-6" onSubmit={onSubmit} noValidate aria-labelledby="page-title">
          {error != null && !fieldError && (
            <p role="alert" className={`${formAlert} mb-0`}>
              {errorMessage(t, error)}
            </p>
          )}
          {children}
          <div>
            <Button type="submit" variant="primary" disabled={pending}>
              {submit}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
  );
}

/** A field's error: the form's own check, an "already exists" naming this field, or the API's issue for it. */
function useFieldError(mutationError: unknown, takenText: (details: Record<string, unknown>) => string) {
  const taken = mutationError instanceof ApiError && mutationError.code === 'ALREADY_EXISTS';
  const fieldError = mutationError instanceof ApiError && (mutationError.issues.length > 0 || taken);
  const error = (field: string, invalid: boolean, own: string): string | undefined => {
    if (invalid) return own;
    if (taken && (mutationError as ApiError).details.field === field) {
      return takenText((mutationError as ApiError).details);
    }
    return fieldIssue(mutationError, field)?.message;
  };
  return { error, fieldError };
}

// Health facilities

interface FacilityForm {
  name: string;
  kind: FacilityKind;
  town: string;
  phone: string;
  isActive: boolean;
}

/** `/facilities/new` and `/facilities/:id/edit` (patients.manage). */
export function FacilityFormPage() {
  const { id } = useParams();
  const facility = useFacility(id);
  if (!id) return <FacilityEditor />;
  return <QueryState query={facility}>{(f) => <FacilityEditor key={f.id} facility={f} />}</QueryState>;
}

function FacilityEditor({ facility }: { facility?: Facility }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const save = useSaveFacility(facility?.id);
  const { register, handleSubmit, formState } = useForm<FacilityForm>({
    defaultValues: {
      name: facility?.name ?? '',
      kind: facility?.kind ?? 'clinic',
      town: facility?.town ?? '',
      phone: facility?.phone ?? '',
      isActive: facility?.isActive ?? true,
    },
  });
  const { error, fieldError } = useFieldError(save.error, () => t('facilities.taken'));
  const errors = formState.errors;

  const onSubmit = handleSubmit((form) => {
    const body = { name: form.name.trim(), kind: form.kind, town: orNull(form.town), phone: orNull(form.phone) };
    save.mutate(facility ? { ...body, isActive: form.isActive } : body, {
      onSuccess: () => void navigate('/facilities'),
    });
  });

  return (
    <FormFrame
      back="/facilities"
      title={facility ? t('facilities.editTitle', { name: facility.name }) : t('facilities.addTitle')}
      error={save.error}
      fieldError={fieldError}
      pending={save.isPending}
      submit={facility ? t('common.save') : t('facilities.add')}
      onSubmit={onSubmit}
    >
      <fieldset className={fieldset}>
        <legend className={legend}>{t('facilities.identity')}</legend>
        <FormField
          label={t('facilities.name')}
          autoFocus
          autoComplete="off"
          error={error('name', !!errors.name, t('errors.required'))}
          {...register('name', { validate: notBlank })}
        />
        <SelectField label={t('facilities.kind')} {...register('kind')}>
          {FACILITY_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`facilities.kinds.${kind}`)}
            </option>
          ))}
        </SelectField>
        <FormField label={t('facilities.town')} error={error('town', false, '')} {...register('town')} />
        <FormField
          label={t('facilities.phone')}
          type="tel"
          error={error('phone', !!errors.phone, t('suppliers.phoneHint'))}
          {...register('phone', { validate: isPhone })}
        />
        {facility && <Checkbox label={t('facilities.activeHelp')} {...register('isActive')} />}
      </fieldset>
    </FormFrame>
  );
}

// Prescribers

interface PrescriberForm {
  fullName: string;
  profession: PrescriberProfession;
  licenceNumber: string;
  facility: PickedFacility | null;
  phone: string;
  isActive: boolean;
}

/** `/prescribers/new` and `/prescribers/:id/edit` (patients.manage). */
export function PrescriberFormPage() {
  const { id } = useParams();
  const prescriber = usePrescriber(id);
  if (!id) return <PrescriberEditor />;
  return <QueryState query={prescriber}>{(p) => <PrescriberEditor key={p.id} prescriber={p} />}</QueryState>;
}

function PrescriberEditor({ prescriber }: { prescriber?: Prescriber }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const save = useSavePrescriber(prescriber?.id);
  const { register, handleSubmit, formState, control } = useForm<PrescriberForm>({
    defaultValues: {
      fullName: prescriber?.fullName ?? '',
      profession: prescriber?.profession ?? 'physician',
      licenceNumber: prescriber?.licenceNumber ?? '',
      facility: prescriber?.facility ?? null,
      phone: prescriber?.phone ?? '',
      isActive: prescriber?.isActive ?? true,
    },
  });
  const { error, fieldError } = useFieldError(save.error, (details) =>
    t('prescribers.taken', { name: String(details.name ?? '') }),
  );
  const errors = formState.errors;

  const onSubmit = handleSubmit((form) => {
    const body = {
      fullName: form.fullName.trim(),
      profession: form.profession,
      licenceNumber: orNull(form.licenceNumber),
      facilityId: form.facility?.id ?? null,
      phone: orNull(form.phone),
    };
    save.mutate(prescriber ? { ...body, isActive: form.isActive } : body, {
      onSuccess: () => void navigate('/prescribers'),
    });
  });

  return (
    <FormFrame
      back="/prescribers"
      title={prescriber ? t('prescribers.editTitle', { name: prescriber.fullName }) : t('prescribers.addTitle')}
      error={save.error}
      fieldError={fieldError}
      pending={save.isPending}
      submit={prescriber ? t('common.save') : t('prescribers.add')}
      onSubmit={onSubmit}
    >
      <fieldset className={fieldset}>
        <legend className={legend}>{t('prescribers.identity')}</legend>
        <FormField
          label={t('prescribers.fullName')}
          autoFocus
          autoComplete="off"
          error={error('fullName', !!errors.fullName, t('errors.required'))}
          {...register('fullName', { validate: notBlank })}
        />
        <SelectField label={t('prescribers.profession')} {...register('profession')}>
          {PRESCRIBER_PROFESSIONS.map((profession) => (
            <option key={profession} value={profession}>
              {t(`prescribers.professions.${profession}`)}
            </option>
          ))}
        </SelectField>
        <FormField
          label={t('prescribers.licenceNumber')}
          hint={t('prescribers.licenceHint')}
          autoComplete="off"
          error={error('licenceNumber', false, '')}
          {...register('licenceNumber')}
        />
        <Controller
          control={control}
          name="facility"
          render={({ field }) => (
            <FacilityPicker
              label={t('prescribers.facility')}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              inputRef={field.ref}
              error={error('facilityId', false, '')}
              clearable
            />
          )}
        />
        <FormField
          label={t('prescribers.phone')}
          type="tel"
          error={error('phone', !!errors.phone, t('suppliers.phoneHint'))}
          {...register('phone', { validate: isPhone })}
        />
        {prescriber && <Checkbox label={t('prescribers.activeHelp')} {...register('isActive')} />}
      </fieldset>
    </FormFrame>
  );
}
