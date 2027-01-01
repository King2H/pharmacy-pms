import {
  USERNAME_PATTERN,
  type Qualification,
  type Role,
  type TemporaryPasswordResponse,
  type User,
} from '@pms/shared';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { Button, Checkbox, Notice, PageContainer, PageHeader } from '../../components/ui/index.js';
import { fieldHint, fieldset, formAlert, formPanel, legend, secretCode, textLink } from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { useCreateUser, useResetPassword, useResetTwoStep, useRoles, useUpdateUser, useUsers } from './queries.js';

interface UserForm {
  username: string;
  fullName: string;
  language: 'am' | 'en';
  qualification: Qualification;
  professionalLicenceNo: string;
  roleIds: string[];
  isActive: boolean;
}

const QUALIFICATIONS: readonly Qualification[] = ['none', 'pharmacist', 'druggist'];

const formValues = (user?: User): UserForm => ({
  username: user?.username ?? '',
  fullName: user?.fullName ?? '',
  language: user?.language ?? 'am',
  qualification: (user?.qualification ?? 'none') as Qualification,
  professionalLicenceNo: user?.professionalLicenceNo ?? '',
  roleIds: user?.roleIds ?? [],
  isActive: user?.isActive ?? true,
});

/**
 * `/users/new` and `/users/:id` (users.manage, #100). A new user works at the signed-in branch and gets a one-time
 * password, shown once to hand over in person; it must be changed at the first sign-in.
 */
export function UserFormPage() {
  const { id } = useParams();
  const users = useUsers('', id !== undefined);
  const roles = useRoles();
  return (
    <QueryState query={roles}>
      {(roleList) =>
        id === undefined ? (
          <UserEditor roles={roleList} />
        ) : (
          <QueryState query={users}>
            {(list) => {
              const user = list.find((u) => u.id === id);
              return user ? <UserEditor key={user.id} user={user} roles={roleList} /> : <NoSuchUser />;
            }}
          </QueryState>
        )
      }
    </QueryState>
  );
}

function NoSuchUser() {
  const { t } = useTranslation();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('users.notFound')}</span>}
          back={{ to: '/users', label: t('users.backToList') }}
        />
      </section>
    </PageContainer>
  );
}

function UserEditor({ user, roles }: { user?: User; roles: Role[] }) {
  const { t, i18n } = useTranslation();
  const session = useSignedIn();
  const { branch } = session;
  const create = useCreateUser();
  const update = useUpdateUser(user?.id ?? '');
  const mutation = user ? update : create;
  const [created, setCreated] = useState<TemporaryPasswordResponse | null>(null);
  const [saved, setSaved] = useState(false);
  const { register, handleSubmit, control, formState } = useForm<UserForm>({ defaultValues: formValues(user) });
  const qualified = useWatch({ control, name: 'qualification' }) !== 'none';
  const roleName = (role: Role) => (i18n.language === 'am' ? role.nameAm : role.nameEn);
  // Inactive roles are offered only to a user who still holds them, so they can be taken away.
  const offered = roles.filter((role) => role.isActive || user?.roleIds.includes(role.id));

  const taken = mutation.error instanceof ApiError && mutation.error.code === 'ALREADY_EXISTS';
  const error = (field: keyof UserForm, own?: string): string | undefined => {
    if (formState.errors[field]) return own ?? t('errors.required');
    if (taken && field === 'username') return t('users.usernameTaken');
    return fieldIssue(mutation.error, field)?.message;
  };
  const anyFieldError = mutation.error instanceof ApiError && (mutation.error.issues.length > 0 || taken);

  const onSubmit = handleSubmit((form) => {
    setSaved(false);
    const details = {
      fullName: form.fullName.trim(),
      language: form.language,
      qualification: form.qualification,
      professionalLicenceNo: form.qualification === 'none' ? null : form.professionalLicenceNo.trim() || null,
      roleIds: form.roleIds,
    };
    if (user) update.mutate({ ...details, isActive: form.isActive }, { onSuccess: () => setSaved(true) });
    else
      create.mutate(
        { ...details, username: form.username.trim().toLowerCase(), branchIds: [branch.id] },
        { onSuccess: setCreated },
      );
  });

  if (created) {
    return (
      <PageContainer>
        <section aria-labelledby="page-title">
          <PageHeader title={<span id="page-title">{t('users.createdTitle', { name: created.user.fullName })}</span>} />
          <OneTimePassword response={created} />
          <p className="m-0 flex flex-wrap gap-4">
            <Link to={`/users/${created.user.id}`} className={textLink}>
              {t('users.openUser')}
            </Link>
            <Link to="/users" className={textLink}>
              {t('users.backToList')}
            </Link>
          </p>
        </section>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={
            <span id="page-title">{user ? t('users.editTitle', { name: user.fullName }) : t('users.addTitle')}</span>
          }
          back={{ to: '/users', label: t('users.backToList') }}
        />
        <form className="flex max-w-2xl flex-col gap-6" onSubmit={onSubmit} noValidate aria-labelledby="page-title">
          {mutation.error && !anyFieldError && (
            <p role="alert" className={`${formAlert} mb-0`}>
              {errorMessage(t, mutation.error)}
            </p>
          )}
          {saved && <Notice tone="success">{t('users.saved')}</Notice>}
          <fieldset className={fieldset}>
            <legend className={legend}>{t('users.identity')}</legend>
            {user ? (
              <p className="m-0 text-body text-text">
                {t('auth.username')}: <code>{user.username}</code>
              </p>
            ) : (
              <FormField
                label={t('auth.username')}
                hint={t('users.usernameHint')}
                autoComplete="off"
                autoFocus
                error={error('username', t('users.usernameHint'))}
                {...register('username', { validate: (value) => USERNAME_PATTERN.test(value.trim().toLowerCase()) })}
              />
            )}
            <FormField
              label={t('admin.fullName')}
              autoComplete="off"
              error={error('fullName')}
              {...register('fullName', { validate: (value) => value.trim() !== '' })}
            />
            <SelectField label={t('users.language')} {...register('language')}>
              <option value="am">አማርኛ</option>
              <option value="en">English</option>
            </SelectField>
            <SelectField
              label={t('users.qualification')}
              hint={t('users.qualificationHint')}
              {...register('qualification')}
            >
              {QUALIFICATIONS.map((q) => (
                <option key={q} value={q}>
                  {t(`users.qualifications.${q}`)}
                </option>
              ))}
            </SelectField>
            {qualified && (
              <FormField
                label={t('users.licence')}
                autoComplete="off"
                error={error('professionalLicenceNo')}
                {...register('professionalLicenceNo', { validate: (value) => value.trim() !== '' })}
              />
            )}
          </fieldset>
          <fieldset className={fieldset}>
            <legend className={legend}>{t('admin.roles')}</legend>
            <p className={`${fieldHint} m-0`}>{t('users.rolesHint')}</p>
            <div className="flex flex-col gap-2">
              {offered.map((role) => (
                <Checkbox key={role.id} label={roleName(role)} value={role.id} {...register('roleIds')} />
              ))}
            </div>
            <p className="m-0 text-body text-text">
              {t('users.branch', { branch: i18n.language === 'am' ? branch.nameAm : branch.nameEn })}
            </p>
            {user && <Checkbox label={t('users.activeHelp')} {...register('isActive')} />}
          </fieldset>
          <div>
            <Button type="submit" variant="primary" disabled={mutation.isPending}>
              {user ? t('common.save') : t('users.add')}
            </Button>
          </div>
        </form>
        {user && <ResetPassword user={user} />}
        {user && user.id !== session.user.id && <ResetTwoStep user={user} />}
      </section>
    </PageContainer>
  );
}

/**
 * For a user who lost their phone and their recovery codes (#170): they are signed out everywhere and set up
 * two-step sign-in again at the next sign-in. Not offered for one's own account (the server refuses it too).
 */
function ResetTwoStep({ user }: { user: User }) {
  const { t } = useTranslation();
  const reset = useResetTwoStep(user.id);
  const [asking, setAsking] = useState(false);
  return (
    <section aria-labelledby="reset-two-step-title" className={`${formPanel} flex max-w-2xl flex-col gap-4`}>
      <h2 id="reset-two-step-title" className="m-0 text-section font-semibold text-text">
        {t('twoStep.resetTitle')}
      </h2>
      {reset.isSuccess ? (
        <Notice tone="success">{t('twoStep.resetDone', { name: user.fullName })}</Notice>
      ) : asking ? (
        <>
          <p className="m-0 text-body text-text">{t('twoStep.resetConfirm', { name: user.fullName })}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={reset.isPending} onClick={() => reset.mutate()}>
              {t('twoStep.resetYes')}
            </Button>
            <Button onClick={() => setAsking(false)}>{t('common.cancel')}</Button>
          </div>
        </>
      ) : (
        <div>
          <Button onClick={() => setAsking(true)}>{t('twoStep.reset')}</Button>
        </div>
      )}
      {reset.error && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, reset.error)}
        </p>
      )}
    </section>
  );
}

/** A new one-time password: the user is signed out everywhere and must choose a new password at sign-in. */
function ResetPassword({ user }: { user: User }) {
  const { t } = useTranslation();
  const reset = useResetPassword(user.id);
  const [asking, setAsking] = useState(false);
  return (
    <section aria-labelledby="reset-title" className={`${formPanel} mt-6 flex max-w-2xl flex-col gap-4`}>
      <h2 id="reset-title" className="m-0 text-section font-semibold text-text">
        {t('users.resetTitle')}
      </h2>
      {reset.data ? (
        <OneTimePassword response={reset.data} />
      ) : asking ? (
        <>
          <p className="m-0 text-body text-text">{t('users.resetConfirm', { name: user.fullName })}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={reset.isPending} onClick={() => reset.mutate()}>
              {t('users.resetYes')}
            </Button>
            <Button onClick={() => setAsking(false)}>{t('common.cancel')}</Button>
          </div>
        </>
      ) : (
        <div>
          <Button onClick={() => setAsking(true)}>{t('users.reset')}</Button>
        </div>
      )}
      {reset.error && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, reset.error)}
        </p>
      )}
    </section>
  );
}

function OneTimePassword({ response }: { response: TemporaryPasswordResponse }) {
  const { t } = useTranslation();
  return (
    <Notice tone="success">
      <p className="mt-0 mb-2">{t('users.oneTimeIntro', { username: response.user.username })}</p>
      <p className="mt-0 mb-2">
        <code className={secretCode} aria-label={t('users.oneTimePassword')}>
          {response.temporaryPassword}
        </code>
      </p>
      <p className="m-0">{t('users.oneTimeHint')}</p>
    </Notice>
  );
}
