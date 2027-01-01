import { ATC_CODE_PATTERN, type Generic } from '@pms/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, Checkbox, EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { formAlert, formPanel, linkButton } from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useCreateGeneric, useGenerics, useUpdateGeneric } from './queries.js';

/** The generic (INN) master (#38): products link to these. */
export function GenericsPage() {
  const { t } = useTranslation();
  const generics = useGenerics();
  const [editing, setEditing] = useState<Generic | null>(null);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('generics.title')}</span>} />
        <QueryState query={generics}>
          {(list) =>
            list.length === 0 ? (
              <EmptyState message={t('generics.empty')} />
            ) : (
              <Table label={t('generics.title')}>
                <thead>
                  <tr>
                    <Th>{t('generics.innName')}</Th>
                    <Th>{t('generics.atcCode')}</Th>
                    <Th>{t('generics.notes')}</Th>
                    <Th>{t('admin.active')}</Th>
                    <Th>
                      <span className="visually-hidden">{t('reference.edit')}</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((generic) => (
                    <tr key={generic.id}>
                      <Td>{generic.innName}</Td>
                      <Td>{generic.atcCode ? <code>{generic.atcCode}</code> : t('common.none')}</Td>
                      <Td>
                        <span className="break-words">{generic.notes ?? ''}</span>
                      </Td>
                      <Td>{generic.isActive ? t('common.yes') : t('common.no')}</Td>
                      <Td>
                        <button
                          type="button"
                          className={linkButton}
                          aria-label={t('reference.editEntry', { name: generic.innName })}
                          onClick={() => setEditing(generic)}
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
          <GenericForm key={editing.id} generic={editing} onDone={() => setEditing(null)} />
        ) : (
          <GenericForm key="new" onDone={() => undefined} />
        )}
      </section>
    </PageContainer>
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
    <form
      className={`${formPanel} flex max-w-xl flex-col gap-4`}
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="generic-form-title"
    >
      <h2 id="generic-form-title" className="m-0 text-section font-semibold text-text">
        {generic ? t('generics.editTitle', { name: generic.innName }) : t('generics.add')}
      </h2>
      {mutation.error && !fieldError && (
        <p role="alert" className={`${formAlert} mb-0`}>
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
      {generic && <Checkbox label={t('generics.activeHelp')} {...register('isActive')} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={mutation.isPending}>
          {generic ? t('common.save') : t('generics.add')}
        </Button>
        {generic && <Button onClick={onDone}>{t('common.cancel')}</Button>}
      </div>
    </form>
  );
}
