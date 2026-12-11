import {
  DISPOSAL_METHODS,
  MAX_DISPOSAL_WITNESSES,
  MIN_DISPOSAL_WITNESSES,
  type CreateDisposalBody,
  type DisposalMethod,
  type QuarantineLot,
} from '@pms/shared';
import { useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useCreateDisposal, useQuarantineStock } from './queries.js';
import { lineIssues, linesOf, QuarantinePicker, validQuantity, type Picks } from './QuarantinePicker.js';

interface DisposalForm {
  method: DisposalMethod | '';
  methodNote: string;
  disposedOn: string | null;
  witnesses: { name: string; role: string }[];
  authorityReference: string;
  note: string;
}

/** `/disposals/new`: destroy stock waiting in Quarantine, with how, two or more witnesses and the authority's reference. */
export function DisposalFormPage() {
  const quarantine = useQuarantineStock();
  return <QueryState query={quarantine}>{({ lots }) => <DisposalEditor lots={lots} />}</QueryState>;
}

function DisposalEditor({ lots }: { lots: QuarantineLot[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateDisposal();
  const [picks, setPicks] = useState<Picks>({});
  const [sent, setSent] = useState<CreateDisposalBody['lines']>([]);
  const form = useForm<DisposalForm>({
    defaultValues: {
      method: '',
      methodNote: '',
      disposedOn: null,
      witnesses: Array.from({ length: MIN_DISPOSAL_WITNESSES }, () => ({ name: '', role: '' })),
      authorityReference: '',
      note: '',
    },
  });
  const { register, handleSubmit, formState, control, setValue } = form;
  const witnesses = useFieldArray({ control, name: 'witnesses' });
  const [method, disposedOn] = useWatch({ control, name: ['method', 'disposedOn'] });
  const lines = linesOf(lots, picks);
  const picksValid = lots.every((lot) => {
    const taken = picks[`${lot.lotId}|${lot.location.id}`];
    return taken === undefined || validQuantity(taken, lot.quantity);
  });

  const submit = handleSubmit(async (values) => {
    if (lines.length === 0 || !picksValid) return;
    const body: CreateDisposalBody = {
      method: values.method as DisposalMethod,
      methodNote: values.methodNote,
      disposedOn: values.disposedOn,
      witnesses: values.witnesses,
      authorityReference: values.authorityReference,
      note: values.note,
      lines,
    };
    setSent(lines);
    const saved = await create.mutateAsync(body);
    await navigate(`/disposals/${saved.id}`);
  });

  const server = (field: string) => fieldIssue(create.error, field)?.message;
  const witnessIssue = (index: number) => {
    const issue = fieldIssue(create.error, 'witnesses');
    return issue && issue.path[2] === index ? issue.message : undefined;
  };

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/disposals">{t('disposals.back')}</Link>
      </p>
      <h1 id="page-title">{t('disposals.addTitle')}</h1>
      <p className="muted">{t('disposals.postedAtOnce')}</p>
      <form noValidate onSubmit={(event) => void submit(event).catch(() => undefined)}>
        {create.error !== null && (
          <p role="alert" className="form-error">
            {errorMessage(t, create.error)}
          </p>
        )}
        <h2 id="lots-title">{t('disposals.linesTitle')}</h2>
        <QuarantinePicker
          lots={lots}
          picks={picks}
          onChange={setPicks}
          issues={lineIssues(create.error, sent)}
          labelledBy="lots-title"
        />
        {formState.isSubmitted && lines.length === 0 && <p className="form-error">{t('disposals.chooseLots')}</p>}

        <h2>{t('disposals.howTitle')}</h2>
        <SelectField
          label={t('disposals.method')}
          error={formState.errors.method ? t('errors.required') : server('method')}
          {...register('method', { required: true })}
        >
          <option value="">…</option>
          {DISPOSAL_METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`disposals.methods.${m}`)}
            </option>
          ))}
        </SelectField>
        {method === 'other' && (
          <FormField
            label={t('disposals.methodNote')}
            error={formState.errors.methodNote ? t('errors.required') : server('methodNote')}
            {...register('methodNote', { validate: (v) => method !== 'other' || v.trim().length > 0 })}
          />
        )}
        <DateField
          label={t('disposals.disposedOn')}
          value={disposedOn}
          onChange={(day) => setValue('disposedOn', day)}
        />
        <p className="field-hint">{t('disposals.disposedOnHint')}</p>
        {server('disposedOn') && <p className="form-error">{server('disposedOn')}</p>}
        <FormField
          label={t('disposals.authorityReference')}
          maxLength={80}
          error={server('authorityReference')}
          {...register('authorityReference')}
        />
        <div className="field">
          <label htmlFor="disposal-note">{t('disposals.note')}</label>
          <textarea id="disposal-note" rows={2} maxLength={1000} {...register('note')} />
        </div>

        <fieldset>
          <legend>{t('disposals.witnessesTitle')}</legend>
          <p className="muted">{t('disposals.witnessesExplain', { count: MIN_DISPOSAL_WITNESSES })}</p>
          {witnesses.fields.map((field, index) => {
            const errors = formState.errors.witnesses?.[index];
            return (
              <div key={field.id} className="inline-form">
                <FormField
                  label={t('disposals.witnessName', { n: index + 1 })}
                  error={errors?.name ? t('disposals.nameRequired') : witnessIssue(index)}
                  {...register(`witnesses.${index}.name`, { validate: (v) => v.trim().length >= 2 })}
                />
                <FormField
                  label={t('disposals.witnessRole', { n: index + 1 })}
                  error={errors?.role ? t('disposals.roleRequired') : undefined}
                  {...register(`witnesses.${index}.role`, { validate: (v) => v.trim().length >= 2 })}
                />
                {witnesses.fields.length > MIN_DISPOSAL_WITNESSES && (
                  <button
                    type="button"
                    onClick={() => witnesses.remove(index)}
                    aria-label={t('disposals.removeWitness', { n: index + 1 })}
                  >
                    {t('disposals.remove')}
                  </button>
                )}
              </div>
            );
          })}
          {witnesses.fields.length < MAX_DISPOSAL_WITNESSES && (
            <button type="button" onClick={() => witnesses.append({ name: '', role: '' })}>
              {t('disposals.addWitness')}
            </button>
          )}
        </fieldset>
        <p>
          <button type="submit" className="primary" disabled={create.isPending}>
            {t('disposals.post')}
          </button>
        </p>
      </form>
    </section>
  );
}
