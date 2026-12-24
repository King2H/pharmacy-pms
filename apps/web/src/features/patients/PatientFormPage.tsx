import {
  ageOn,
  MAX_PATIENT_AGE,
  PATIENT_ID_TYPES,
  PHONE_PATTERN,
  type Patient,
  type PatientIdType,
  type PatientSex,
  type UpdatePatientRequest,
} from '@pms/shared';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ApiError } from '../../lib/api.js';
import { today } from '../../lib/dates.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { AllergySection } from './AllergySection.js';
import { useCreatePatient, usePatient, useUpdatePatient } from './queries.js';

/** Every field as the form holds it: text, '' for none. */
interface PatientForm {
  fullName: string;
  sex: PatientSex | '';
  /** Whether the date of birth is known, or only the age (G20). */
  birthKnown: 'date' | 'age';
  birthDate: string | null;
  ageYears: string;
  phone: string;
  idType: PatientIdType | '';
  idNumber: string;
  address: string;
  notes: string;
  isActive: boolean;
}

const TEXT_FIELDS = ['phone', 'address', 'notes'] as const;

function formValues(patient?: Patient): PatientForm {
  return {
    fullName: patient?.fullName ?? '',
    sex: patient?.sex ?? '',
    birthKnown: patient && !patient.birthDateEstimated ? 'date' : 'age',
    birthDate: patient && !patient.birthDateEstimated ? patient.birthDate : null,
    ageYears: patient ? String(ageOn(patient.birthDate, today())) : '',
    phone: patient?.phone ?? '',
    idType: patient?.idType ?? '',
    idNumber: patient?.idNumber ?? '',
    address: patient?.address ?? '',
    notes: patient?.notes ?? '',
    isActive: patient?.isActive ?? true,
  };
}

const isAge = (value: string) => /^\d{1,3}$/.test(value.trim()) && Number(value) <= MAX_PATIENT_AGE;
const isPhone = (value: string) => value.trim() === '' || PHONE_PATTERN.test(value.trim().replace(/\s+/g, ' '));
const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** The date of birth or the age, sent only when it changed (an unchanged age would move an estimate). */
function birthOf(form: PatientForm, patient?: Patient): { birthDate?: string; ageYears?: number } {
  if (form.birthKnown === 'date') {
    const birthDate = form.birthDate as string;
    return patient && !patient.birthDateEstimated && patient.birthDate === birthDate ? {} : { birthDate };
  }
  const ageYears = Number(form.ageYears.trim());
  return patient?.birthDateEstimated && ageOn(patient.birthDate, today()) === ageYears ? {} : { ageYears };
}

/** `/patients/new` and `/patients/:id/edit` (patients.manage). */
export function PatientFormPage() {
  const { id } = useParams();
  const patient = usePatient(id);
  if (!id) return <PatientEditor />;
  return <QueryState query={patient}>{(p) => <PatientEditor key={p.id} patient={p} />}</QueryState>;
}

function PatientEditor({ patient }: { patient?: Patient }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreatePatient();
  const update = useUpdatePatient(patient?.id ?? '');
  const mutation = patient ? update : create;
  const { register, handleSubmit, formState, control } = useForm<PatientForm>({
    defaultValues: formValues(patient),
  });
  const birthKnown = useWatch({ control, name: 'birthKnown' });

  const taken = mutation.error instanceof ApiError && mutation.error.code === 'ALREADY_EXISTS';
  const error = (field: keyof PatientForm, own?: string): string | undefined => {
    if (formState.errors[field]) return own ?? t('errors.required');
    if (taken && field === 'idNumber') {
      return t('patients.taken', { code: String((mutation.error as ApiError).details.code ?? '') });
    }
    return fieldIssue(mutation.error, field)?.message;
  };
  const anyFieldError = mutation.error instanceof ApiError && (mutation.error.issues.length > 0 || taken);

  const onSubmit = handleSubmit((form) => {
    const idNumber = orNull(form.idNumber);
    const body = {
      fullName: form.fullName.trim(),
      sex: form.sex as PatientSex,
      idType: form.idType === '' ? null : form.idType,
      idNumber,
      ...Object.fromEntries(TEXT_FIELDS.map((field) => [field, orNull(form[field])])),
      ...birthOf(form, patient),
    };
    if (patient) {
      update.mutate({ ...body, isActive: form.isActive } as UpdatePatientRequest, {
        onSuccess: () => void navigate('/patients'),
      });
    } else {
      // A new patient's allergies are recorded next, on their page (#160).
      create.mutate(body, { onSuccess: (created) => void navigate(`/patients/${created.id}/edit#allergies`) });
    }
  });

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/patients">{t('common.cancel')}</Link>
      </p>
      <h1 id="page-title">{patient ? t('patients.editTitle', { name: patient.fullName }) : t('patients.addTitle')}</h1>
      <form className="product-form" onSubmit={onSubmit} noValidate aria-labelledby="page-title">
        {mutation.error && !anyFieldError && (
          <p role="alert" className="form-error">
            {errorMessage(t, mutation.error)}
          </p>
        )}
        <fieldset>
          <legend>{t('patients.identity')}</legend>
          {patient && (
            <p>
              {t('patients.code')}: <code>{patient.code}</code>
            </p>
          )}
          <FormField
            label={t('patients.fullName')}
            autoFocus
            autoComplete="off"
            error={error('fullName')}
            {...register('fullName', { validate: (value) => value.trim() !== '' })}
          />
          <fieldset className="choice" aria-invalid={formState.errors.sex ? true : undefined}>
            <legend>{t('patients.sex')}</legend>
            {(['female', 'male'] as const).map((sex) => (
              <label key={sex}>
                <input type="radio" value={sex} {...register('sex', { required: true })} /> {t(`patients.sexes.${sex}`)}
              </label>
            ))}
            {error('sex') && <p className="field-error">{error('sex', t('patients.chooseSex'))}</p>}
          </fieldset>
          <fieldset className="choice">
            <legend>{t('patients.birth')}</legend>
            <label>
              <input type="radio" value="date" {...register('birthKnown')} /> {t('patients.birthKnown')}
            </label>
            <label>
              <input type="radio" value="age" {...register('birthKnown')} /> {t('patients.ageOnly')}
            </label>
          </fieldset>
          {birthKnown === 'date' ? (
            <div className="field">
              <Controller
                control={control}
                name="birthDate"
                rules={{ validate: (value) => birthKnown !== 'date' || (value !== null && value <= today()) }}
                render={({ field }) => (
                  <DateField label={t('patients.birthDate')} value={field.value} onChange={field.onChange} />
                )}
              />
              {(formState.errors.birthDate || fieldIssue(mutation.error, 'birthDate')) && (
                <p className="field-error">{error('birthDate', t('patients.birthDateHint'))}</p>
              )}
            </div>
          ) : (
            <FormField
              label={t('patients.age')}
              hint={t('patients.ageHint')}
              inputMode="numeric"
              autoComplete="off"
              error={error('ageYears', t('patients.ageHint'))}
              {...register('ageYears', { validate: (value) => birthKnown !== 'age' || isAge(value) })}
            />
          )}
        </fieldset>
        <fieldset>
          <legend>{t('patients.contact')}</legend>
          <FormField
            label={t('patients.phone')}
            type="tel"
            error={error('phone', t('suppliers.phoneHint'))}
            {...register('phone', { validate: isPhone })}
          />
          <FormField label={t('patients.address')} error={error('address')} {...register('address')} />
          <SelectField
            label={t('patients.idType')}
            hint={t('patients.idHint')}
            error={error('idType', t('patients.idTypeNeeded'))}
            {...register('idType', {
              validate: (value, form) => value !== '' || form.idNumber.trim() === '',
            })}
          >
            <option value="">{t('patients.noId')}</option>
            {PATIENT_ID_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`patients.idTypes.${type}`)}
              </option>
            ))}
          </SelectField>
          <FormField
            label={t('patients.idNumber')}
            autoComplete="off"
            error={error('idNumber', t('patients.idNumberNeeded'))}
            {...register('idNumber', {
              validate: (value, form) => value.trim() !== '' || form.idType === '',
            })}
          />
        </fieldset>
        <fieldset>
          <legend>{t('patients.clinical')}</legend>
          <FormField label={t('patients.notes')} error={error('notes')} {...register('notes')} />
          {patient && (
            <div className="field">
              <label>
                <input type="checkbox" {...register('isActive')} /> {t('patients.activeHelp')}
              </label>
            </div>
          )}
        </fieldset>
        <button type="submit" className="primary" disabled={mutation.isPending}>
          {patient ? t('common.save') : t('patients.add')}
        </button>
      </form>
      {patient ? <AllergySection patient={patient} /> : <p className="muted">{t('patients.allergiesNext')}</p>}
    </section>
  );
}
