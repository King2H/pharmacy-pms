import {
  ALLERGY_REACTION_TYPES,
  ALLERGY_SEVERITIES,
  ALLERGY_SOURCES,
  type AllergyReactionType,
  type AllergySeverity,
  type AllergySource,
  type Patient,
  type PatientAllergy,
} from '@pms/shared';
import { useId, useState, type FormEvent } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormField } from '../../components/FormField.js';
import { SelectField } from '../../components/SelectField.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { GenericPicker, type PickedGeneric } from '../catalogue/index.js';
import { AllergySubstance, AllergySummary } from './AllergySummary.js';
import { useAddAllergy, useConfirmNoKnownAllergies, useRemoveAllergy, useUpdatePatient } from './queries.js';

/**
 * The allergy record on the patient's page (#160, CA-04), for those who keep patients (patients.manage): record an
 * entry, remove one made in error with the reason, confirm that the patient has no known allergies, and clear the
 * free text from before once it is recorded entry by entry.
 */
export function AllergySection({ patient }: { patient: Patient }) {
  const { t } = useTranslation();
  const [removing, setRemoving] = useState<PatientAllergy | null>(null);
  const [adding, setAdding] = useState(false);
  const record = patient.allergyRecord;
  return (
    <section aria-labelledby="allergies-title" id="allergies">
      <h2 id="allergies-title">{t('allergies.title')}</h2>
      <AllergySummary
        record={record}
        earlierNotes={null}
        actions={(entry) => (
          <button type="button" className="link" onClick={() => setRemoving(entry)}>
            {t('allergies.remove')}
          </button>
        )}
      />
      {removing && <RemoveForm patientId={patient.id} entry={removing} onDone={() => setRemoving(null)} />}
      {adding ? (
        <AddForm patientId={patient.id} onDone={() => setAdding(false)} />
      ) : (
        <p>
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            {t('allergies.add')}
          </button>{' '}
          {record.status !== 'recorded' && <ConfirmNoKnown patientId={patient.id} />}
        </p>
      )}
      {patient.earlierAllergyNotes && <EarlierNotes patient={patient} />}
    </section>
  );
}

function ConfirmNoKnown({ patientId }: { patientId: string }) {
  const { t } = useTranslation();
  const confirm = useConfirmNoKnownAllergies(patientId);
  return (
    <>
      <button type="button" disabled={confirm.isPending} onClick={() => confirm.mutate(undefined)}>
        {t('allergies.confirmNoKnown')}
      </button>{' '}
      <span className="muted">{t('allergies.confirmNoKnownHelp')}</span>
      {confirm.error != null && (
        <span role="alert" className="form-error">
          {' '}
          {errorMessage(t, confirm.error)}
        </span>
      )}
    </>
  );
}

function EarlierNotes({ patient }: { patient: Patient }) {
  const { t } = useTranslation();
  const update = useUpdatePatient(patient.id);
  return (
    <div className="notice" role="note">
      <p>
        <strong>{t('allergies.earlierNotes')}:</strong> {patient.earlierAllergyNotes}
      </p>
      <p className="muted">{t('allergies.earlierNotesHelp')}</p>
      <p>
        <button type="button" disabled={update.isPending} onClick={() => update.mutate({ earlierAllergyNotes: null })}>
          {t('allergies.clearEarlierNotes')}
        </button>
      </p>
    </div>
  );
}

function RemoveForm({ patientId, entry, onDone }: { patientId: string; entry: PatientAllergy; onDone: () => void }) {
  const { t } = useTranslation();
  const remove = useRemoveAllergy(patientId);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reason.trim() === '') return;
    remove.mutate({ allergyId: entry.id, reason: reason.trim() }, { onSuccess: onDone });
  };
  const substance = entry.generic?.innName ?? entry.substance ?? '';
  return (
    <form onSubmit={submit} aria-label={t('allergies.removeTitle', { substance })} noValidate>
      <h3>
        {t('allergies.remove')}: <AllergySubstance entry={entry} />
      </h3>
      {remove.error != null && (
        <p role="alert" className="form-error">
          {errorMessage(t, remove.error)}
        </p>
      )}
      <div className="field">
        <label htmlFor={reasonId}>{t('allergies.removeReason')}</label>
        <textarea
          id={reasonId}
          rows={2}
          maxLength={500}
          autoFocus
          aria-describedby={`${reasonId}-hint`}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="hint" id={`${reasonId}-hint`}>
          {t('allergies.removeHint')}
        </p>
      </div>
      <p>
        <button type="submit" className="danger" disabled={remove.isPending || reason.trim() === ''}>
          {t('allergies.remove')}
        </button>{' '}
        <button type="button" onClick={onDone}>
          {t('allergies.keep')}
        </button>
      </p>
    </form>
  );
}

interface AllergyForm {
  coded: 'yes' | 'no';
  generic: PickedGeneric | null;
  substance: string;
  reactionType: AllergyReactionType | '';
  severity: AllergySeverity | '';
  source: AllergySource | '';
  reaction: string;
}

function AddForm({ patientId, onDone }: { patientId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const add = useAddAllergy(patientId);
  const { register, handleSubmit, control, formState } = useForm<AllergyForm>({
    defaultValues: {
      coded: 'yes',
      generic: null,
      substance: '',
      reactionType: '',
      severity: '',
      source: '',
      reaction: '',
    },
  });
  const coded = useWatch({ control, name: 'coded' }) === 'yes';
  const issue = (field: string) => fieldIssue(add.error, field)?.message;
  const choose = (field: 'reactionType' | 'severity' | 'source') =>
    formState.errors[field] ? t('allergies.chooseOption') : issue(field);

  const onSubmit = handleSubmit((form) => {
    const reaction = form.reaction.trim();
    add.mutate(
      {
        ...(form.coded === 'yes' ? { genericId: form.generic?.id } : { substance: form.substance.trim() }),
        reactionType: form.reactionType as AllergyReactionType,
        severity: form.severity as AllergySeverity,
        source: form.source as AllergySource,
        reaction: reaction === '' ? null : reaction,
      },
      { onSuccess: onDone },
    );
  });

  return (
    <form className="product-form" onSubmit={onSubmit} noValidate aria-labelledby="allergy-add-title">
      <h3 id="allergy-add-title">{t('allergies.addTitle')}</h3>
      {add.error != null && !fieldIssue(add.error, 'genericId') && (
        <p role="alert" className="form-error">
          {errorMessage(t, add.error)}
        </p>
      )}
      <fieldset className="choice">
        <legend>{t('allergies.substance')}</legend>
        <label>
          <input type="radio" value="yes" {...register('coded')} /> {t('allergies.coded')}
        </label>
        <label>
          <input type="radio" value="no" {...register('coded')} /> {t('allergies.notCoded')}
        </label>
      </fieldset>
      {coded ? (
        <Controller
          control={control}
          name="generic"
          rules={{ validate: (value, form) => form.coded !== 'yes' || value !== null }}
          render={({ field }) => (
            <GenericPicker
              label={t('allergies.generic')}
              value={field.value}
              onChange={field.onChange}
              inputRef={field.ref}
              onBlur={field.onBlur}
              error={formState.errors.generic ? t('allergies.chooseGeneric') : issue('genericId')}
            />
          )}
        />
      ) : (
        <FormField
          label={t('allergies.substanceText')}
          hint={t('allergies.uncoded')}
          autoComplete="off"
          maxLength={200}
          error={formState.errors.substance ? t('allergies.writeSubstance') : issue('substance')}
          {...register('substance', { validate: (value, form) => form.coded !== 'no' || value.trim() !== '' })}
        />
      )}
      <SelectField
        label={t('allergies.reactionType')}
        error={choose('reactionType')}
        {...register('reactionType', { required: true })}
      >
        <option value="" />
        {ALLERGY_REACTION_TYPES.map((type) => (
          <option key={type} value={type}>
            {t(`allergies.reactionTypes.${type}`)}
          </option>
        ))}
      </SelectField>
      <SelectField
        label={t('allergies.severity')}
        error={choose('severity')}
        {...register('severity', { required: true })}
      >
        <option value="" />
        {ALLERGY_SEVERITIES.map((severity) => (
          <option key={severity} value={severity}>
            {t(`allergies.severities.${severity}`)}
          </option>
        ))}
      </SelectField>
      <SelectField label={t('allergies.source')} error={choose('source')} {...register('source', { required: true })}>
        <option value="" />
        {ALLERGY_SOURCES.map((source) => (
          <option key={source} value={source}>
            {t(`allergies.sources.${source}`)}
          </option>
        ))}
      </SelectField>
      <FormField label={t('allergies.reaction')} maxLength={500} error={issue('reaction')} {...register('reaction')} />
      <p>
        <button type="submit" className="primary" disabled={add.isPending}>
          {t('allergies.save')}
        </button>{' '}
        <button type="button" onClick={onDone}>
          {t('common.cancel')}
        </button>
      </p>
    </form>
  );
}
