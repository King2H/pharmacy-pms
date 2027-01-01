import { REFERENCE_KIND_CODES, REFERENCE_KINDS, type ReferenceEntry, type ReferenceKind } from '@pms/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { NavLink, useParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, Checkbox, EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { focusRing, formAlert, formPanel, linkButton, sectionHeading } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('reference.title')}</span>} />
        <nav aria-label={t('reference.lists')}>
          <ul className="mt-0 mb-6 flex list-none flex-wrap gap-1 border-0 border-b border-solid border-border p-0">
            {REFERENCE_KIND_CODES.map((code) => (
              <li key={code}>
                <NavLink
                  to={`/reference/${code}`}
                  className={({ isActive }) =>
                    `-mb-px block rounded-t border-0 border-b-3 border-solid px-3 py-2 text-body no-underline ${focusRing} ${
                      isActive
                        ? 'border-primary font-semibold text-text'
                        : 'border-transparent text-text-muted hover:text-text'
                    }`
                  }
                >
                  {t(`reference.kinds.${code}`)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        {isKind(kind) ? (
          <ReferenceList key={kind} kind={kind} />
        ) : (
          <p role="alert" className={formAlert}>
            {t('common.notFound')}
          </p>
        )}
      </section>
    </PageContainer>
  );
}

function ReferenceList({ kind }: { kind: ReferenceKind }) {
  const { t, i18n } = useTranslation();
  const entries = useReferenceEntries(kind);
  const [editing, setEditing] = useState<ReferenceEntry | null>(null);
  return (
    <>
      <h2 className={sectionHeading}>{t(`reference.kinds.${kind}`)}</h2>
      <QueryState query={entries}>
        {(list) =>
          list.length === 0 ? (
            <EmptyState message={t('reference.empty')} />
          ) : (
            <Table label={t(`reference.kinds.${kind}`)}>
              <thead>
                <tr>
                  <Th>{t('admin.code')}</Th>
                  <Th>{t('reference.nameEn')}</Th>
                  <Th>{t('reference.nameAm')}</Th>
                  <Th>{t('admin.active')}</Th>
                  <Th>
                    <span className="visually-hidden">{t('reference.edit')}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {list.map((entry) => (
                  <tr key={entry.id}>
                    <Td>
                      <code>{entry.code}</code>
                    </Td>
                    <Td lang="en">{entry.nameEn}</Td>
                    <Td lang="am">{entry.nameAm}</Td>
                    <Td>{entry.isActive ? t('common.yes') : t('common.no')}</Td>
                    <Td>
                      <button
                        type="button"
                        className={linkButton}
                        aria-label={t('reference.editEntry', {
                          name: i18n.language === 'am' ? entry.nameAm : entry.nameEn,
                        })}
                        onClick={() => setEditing(entry)}
                      >
                        {t('reference.edit')}
                      </button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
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
    <form
      className={`${formPanel} flex max-w-xl flex-col gap-4`}
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="add-title"
    >
      <h3 id="add-title" className="m-0 text-body font-semibold text-text">
        {t('reference.add')}
      </h3>
      {create.error && !fieldError && (
        <p role="alert" className={`${formAlert} mb-0`}>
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
      <div>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {t('reference.add')}
        </Button>
      </div>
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
    <form
      className={`${formPanel} flex max-w-xl flex-col gap-4`}
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="edit-title"
    >
      <h3 id="edit-title" className="m-0 text-body font-semibold text-text">
        {t('reference.editTitle')} <code>{entry.code}</code>
      </h3>
      {update.error && !fieldError && (
        <p role="alert" className={`${formAlert} mb-0`}>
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
      <Checkbox label={t('reference.activeHelp')} {...register('isActive')} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={update.isPending}>
          {t('common.save')}
        </Button>
        <Button onClick={onDone}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}
