import { REFERENCE_KIND_CODES, REFERENCE_KINDS, type ReferenceEntry, type ReferenceKind } from '@pms/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { NavLink, useParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useCreateReferenceEntry, useReferenceEntries, useUpdateReferenceEntry } from './queries.js';

const isKind = (value: string | undefined): value is ReferenceKind =>
  value !== undefined && (REFERENCE_KIND_CODES as string[]).includes(value);

/** The catalogue reference lists (#37): one tab per list, where entries are added, renamed and (de)activated. */
export function ReferencePage() {
  const { t } = useTranslation();
  const { kind } = useParams();
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('reference.title')}</h1>
      <nav className="tabs" aria-label={t('reference.lists')}>
        <ul>
          {REFERENCE_KIND_CODES.map((code) => (
            <li key={code}>
              <NavLink to={`/reference/${code}`}>{t(`reference.kinds.${code}`)}</NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {isKind(kind) ? <ReferenceList key={kind} kind={kind} /> : <p role="alert">{t('common.notFound')}</p>}
    </section>
  );
}

function ReferenceList({ kind }: { kind: ReferenceKind }) {
  const { t, i18n } = useTranslation();
  const entries = useReferenceEntries(kind);
  const [editing, setEditing] = useState<ReferenceEntry | null>(null);
  return (
    <>
      <h2>{t(`reference.kinds.${kind}`)}</h2>
      <QueryState query={entries}>
        {(list) =>
          list.length === 0 ? (
            <p className="muted">{t('reference.empty')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('admin.code')}</th>
                  <th scope="col">{t('reference.nameEn')}</th>
                  <th scope="col">{t('reference.nameAm')}</th>
                  <th scope="col">{t('admin.active')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('reference.edit')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <code>{entry.code}</code>
                    </td>
                    <td lang="en">{entry.nameEn}</td>
                    <td lang="am">{entry.nameAm}</td>
                    <td>{entry.isActive ? t('common.yes') : t('common.no')}</td>
                    <td>
                      <button
                        type="button"
                        className="link"
                        aria-label={t('reference.editEntry', {
                          name: i18n.language === 'am' ? entry.nameAm : entry.nameEn,
                        })}
                        onClick={() => setEditing(entry)}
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
        <EditEntryForm key={editing.id} kind={kind} entry={editing} onDone={() => setEditing(null)} />
      ) : (
        <AddEntryForm kind={kind} />
      )}
    </>
  );
}

/** The server's objection to a field, if any. */
function serverIssue(error: unknown, field: string) {
  return error instanceof ApiError ? error.issues.find((issue) => issue.path.includes(field)) : undefined;
}

const notBlank = (value: string) => value.trim() !== '';

/** A name left blank here, or refused by the server (which trims and checks it again). */
function nameError(t: (key: string) => string, invalid: unknown, error: unknown, field: string) {
  return invalid || serverIssue(error, field) ? t('errors.required') : undefined;
}

function AddEntryForm({ kind }: { kind: ReferenceKind }) {
  const { t } = useTranslation();
  const create = useCreateReferenceEntry(kind);
  const { register, handleSubmit, formState, reset } = useForm({
    defaultValues: { code: '', nameEn: '', nameAm: '' },
  });
  const codeTaken = create.error instanceof ApiError && create.error.code === 'ALREADY_EXISTS';
  const codeError = formState.errors.code
    ? formState.errors.code.type === 'required'
      ? t('errors.required')
      : t(`reference.codeHints.${kind}`)
    : codeTaken
      ? t('reference.codeTaken')
      : serverIssue(create.error, 'code') && t(`reference.codeHints.${kind}`);
  const fieldError =
    codeTaken ||
    serverIssue(create.error, 'code') ||
    serverIssue(create.error, 'nameEn') ||
    serverIssue(create.error, 'nameAm');
  const onSubmit = handleSubmit((form) =>
    create.mutate(form, { onSuccess: () => reset({ code: '', nameEn: '', nameAm: '' }) }),
  );
  return (
    <form className="panel" onSubmit={onSubmit} noValidate aria-labelledby="add-title">
      <h3 id="add-title">{t('reference.add')}</h3>
      {create.error && !fieldError && (
        <p role="alert" className="form-error">
          {errorMessage(t, create.error)}
        </p>
      )}
      <FormField
        label={t('admin.code')}
        hint={t(`reference.codeHints.${kind}`)}
        autoComplete="off"
        error={codeError || undefined}
        {...register('code', { required: true, pattern: REFERENCE_KINDS[kind].code.pattern })}
      />
      <FormField
        label={t('reference.nameEn')}
        lang="en"
        error={nameError(t, formState.errors.nameEn, create.error, 'nameEn')}
        {...register('nameEn', { required: true, validate: notBlank })}
      />
      <FormField
        label={t('reference.nameAm')}
        lang="am"
        error={nameError(t, formState.errors.nameAm, create.error, 'nameAm')}
        {...register('nameAm', { required: true, validate: notBlank })}
      />
      <button type="submit" className="primary" disabled={create.isPending}>
        {t('reference.add')}
      </button>
    </form>
  );
}

function EditEntryForm({ kind, entry, onDone }: { kind: ReferenceKind; entry: ReferenceEntry; onDone: () => void }) {
  const { t } = useTranslation();
  const update = useUpdateReferenceEntry(kind);
  const { register, handleSubmit, formState } = useForm({
    defaultValues: { nameEn: entry.nameEn, nameAm: entry.nameAm, isActive: entry.isActive },
  });
  const onSubmit = handleSubmit((form) => update.mutate({ id: entry.id, ...form }, { onSuccess: onDone }));
  const fieldError = serverIssue(update.error, 'nameEn') || serverIssue(update.error, 'nameAm');
  return (
    <form className="panel" onSubmit={onSubmit} noValidate aria-labelledby="edit-title">
      <h3 id="edit-title">
        {t('reference.editTitle')} <code>{entry.code}</code>
      </h3>
      {update.error && !fieldError && (
        <p role="alert" className="form-error">
          {errorMessage(t, update.error)}
        </p>
      )}
      <FormField
        label={t('reference.nameEn')}
        lang="en"
        autoFocus
        error={nameError(t, formState.errors.nameEn, update.error, 'nameEn')}
        {...register('nameEn', { required: true, validate: notBlank })}
      />
      <FormField
        label={t('reference.nameAm')}
        lang="am"
        error={nameError(t, formState.errors.nameAm, update.error, 'nameAm')}
        {...register('nameAm', { required: true, validate: notBlank })}
      />
      <div className="field">
        <label>
          <input type="checkbox" {...register('isActive')} /> {t('reference.activeHelp')}
        </label>
      </div>
      <button type="submit" className="primary" disabled={update.isPending}>
        {t('common.save')}
      </button>
      <button type="button" onClick={onDone}>
        {t('common.cancel')}
      </button>
    </form>
  );
}
