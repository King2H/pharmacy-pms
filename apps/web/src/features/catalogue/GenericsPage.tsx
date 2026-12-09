import { ATC_CODE_PATTERN, type Generic } from '@pms/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useCreateGeneric, useGenerics, useUpdateGeneric } from './queries.js';

/** The generic (INN) master (#38): products link to these. */
export function GenericsPage() {
  const { t } = useTranslation();
  const generics = useGenerics();
  const [editing, setEditing] = useState<Generic | null>(null);
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('generics.title')}</h1>
      <QueryState query={generics}>
        {(list) =>
          list.length === 0 ? (
            <p className="muted">{t('generics.empty')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('generics.innName')}</th>
                  <th scope="col">{t('generics.atcCode')}</th>
                  <th scope="col">{t('generics.notes')}</th>
                  <th scope="col">{t('admin.active')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('reference.edit')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((generic) => (
                  <tr key={generic.id}>
                    <td>{generic.innName}</td>
                    <td>{generic.atcCode ? <code>{generic.atcCode}</code> : t('common.none')}</td>
                    <td className="wrap">{generic.notes ?? ''}</td>
                    <td>{generic.isActive ? t('common.yes') : t('common.no')}</td>
                    <td>
                      <button
                        type="button"
                        className="link"
                        aria-label={t('reference.editEntry', { name: generic.innName })}
                        onClick={() => setEditing(generic)}
                      >
                        {t('reference.edit')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </QueryState>
      {editing ? (
        <GenericForm key={editing.id} generic={editing} onDone={() => setEditing(null)} />
      ) : (
        <GenericForm key="new" onDone={() => undefined} />
      )}
    </section>
  );
}

type Form = { innName: string; atcCode: string; notes: string; isActive: boolean };

function GenericForm({ generic, onDone }: { generic?: Generic; onDone: () => void }) {
  const { t } = useTranslation();
  const create = useCreateGeneric();
  const update = useUpdateGeneric();
  const mutation = generic ? update : create;
  const empty: Form = { innName: '', atcCode: '', notes: '', isActive: true };
  const { register, handleSubmit, formState, reset } = useForm<Form>({
    defaultValues: generic
      ? {
          innName: generic.innName,
          atcCode: generic.atcCode ?? '',
          notes: generic.notes ?? '',
          isActive: generic.isActive,
        }
      : empty,
  });
  const nameTaken = mutation.error instanceof ApiError && mutation.error.code === 'ALREADY_EXISTS';
  const fieldError = nameTaken || fieldIssue(mutation.error, 'innName') || fieldIssue(mutation.error, 'atcCode');
  const onSubmit = handleSubmit((form) => {
    const body = {
      innName: form.innName.trim(),
      atcCode: form.atcCode.trim() || null,
      notes: form.notes.trim() || null,
    };
    if (generic) update.mutate({ id: generic.id, ...body, isActive: form.isActive }, { onSuccess: onDone });
    else create.mutate(body, { onSuccess: () => reset(empty) });
  });
  return (
    <form className="panel" onSubmit={onSubmit} noValidate aria-labelledby="generic-form-title">
      <h2 id="generic-form-title">
        {generic ? t('generics.editTitle', { name: generic.innName }) : t('generics.add')}
      </h2>
      {mutation.error && !fieldError && (
        <p role="alert" className="form-error">
          {errorMessage(t, mutation.error)}
        </p>
      )}
      <FormField
        label={t('generics.innName')}
        lang="en"
        error={
          formState.errors.innName || fieldIssue(mutation.error, 'innName')
            ? t('errors.required')
            : nameTaken
              ? t('generics.nameTaken')
              : undefined
        }
        {...register('innName', { validate: (value) => value.trim() !== '' })}
      />
      <FormField
        label={t('generics.atcCode')}
        hint={t('generics.atcHint')}
        autoComplete="off"
        error={formState.errors.atcCode || fieldIssue(mutation.error, 'atcCode') ? t('generics.atcHint') : undefined}
        {...register('atcCode', {
          validate: (value) => value.trim() === '' || ATC_CODE_PATTERN.test(value.trim().toUpperCase()),
        })}
      />
      <FormField label={t('generics.notes')} {...register('notes')} />
      {generic && (
        <div className="field">
          <label>
            <input type="checkbox" {...register('isActive')} /> {t('generics.activeHelp')}
          </label>
        </div>
      )}
      <button type="submit" className="primary" disabled={mutation.isPending}>
        {generic ? t('common.save') : t('generics.add')}
      </button>
      {generic && (
        <button type="button" onClick={onDone}>
          {t('common.cancel')}
        </button>
      )}
    </form>
  );
}
