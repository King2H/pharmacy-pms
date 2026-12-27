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
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('users.notFound')}</h1>
      <Link to="/users">{t('users.backToList')}</Link>
    </section>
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
      <section aria-labelledby="page-title">
        <h1 id="page-title">{t('users.createdTitle', { name: created.user.fullName })}</h1>
        <OneTimePassword response={created} />
        <p className="actions">
          <Link to={`/users/${created.user.id}`}>{t('users.openUser')}</Link>
          <Link to="/users">{t('users.backToList')}</Link>
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/users">{t('users.backToList')}</Link>
      </p>
      <h1 id="page-title">{user ? t('users.editTitle', { name: user.fullName }) : t('users.addTitle')}</h1>
      <form className="product-form" onSubmit={onSubmit} noValidate aria-labelledby="page-title">
        {mutation.error && !anyFieldError && (
          <p role="alert" className="form-error">
            {errorMessage(t, mutation.error)}
          </p>
        )}
        {saved && (
          <p role="status" className="notice">
            {t('users.saved')}
          </p>
        )}
        <fieldset>
          <legend>{t('users.identity')}</legend>
          {user ? (
            <p>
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
        <fieldset>
          <legend>{t('admin.roles')}</legend>
          <p className="field-hint">{t('users.rolesHint')}</p>
          {offered.map((role) => (
            <div className="field" key={role.id}>
              <label>
                <input type="checkbox" value={role.id} {...register('roleIds')} /> {roleName(role)}
              </label>
            </div>
          ))}
          <p>{t('users.branch', { branch: i18n.language === 'am' ? branch.nameAm : branch.nameEn })}</p>
          {user && (
            <div className="field">
              <label>
                <input type="checkbox" {...register('isActive')} /> {t('users.activeHelp')}
              </label>
            </div>
          )}
        </fieldset>
        <button type="submit" className="primary" disabled={mutation.isPending}>
          {user ? t('common.save') : t('users.add')}
        </button>
      </form>
      {user && <ResetPassword user={user} />}
      {user && user.id !== session.user.id && <ResetTwoStep user={user} />}
    </section>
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
    <section aria-labelledby="reset-two-step-title" className="product-form">
      <h2 id="reset-two-step-title">{t('twoStep.resetTitle')}</h2>
      {reset.isSuccess ? (
        <p role="status" className="notice">
          {t('twoStep.resetDone', { name: user.fullName })}
        </p>
      ) : asking ? (
        <>
          <p>{t('twoStep.resetConfirm', { name: user.fullName })}</p>
          <p className="actions">
            <button type="button" className="primary" disabled={reset.isPending} onClick={() => reset.mutate()}>
              {t('twoStep.resetYes')}
            </button>
            <button type="button" onClick={() => setAsking(false)}>
              {t('common.cancel')}
            </button>
          </p>
        </>
      ) : (
        <button type="button" onClick={() => setAsking(true)}>
          {t('twoStep.reset')}
        </button>
      )}
      {reset.error && (
        <p role="alert" className="form-error">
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
    <section aria-labelledby="reset-title" className="product-form">
      <h2 id="reset-title">{t('users.resetTitle')}</h2>
      {reset.data ? (
        <OneTimePassword response={reset.data} />
      ) : asking ? (
        <>
          <p>{t('users.resetConfirm', { name: user.fullName })}</p>
          <p className="actions">
            <button type="button" className="primary" disabled={reset.isPending} onClick={() => reset.mutate()}>
              {t('users.resetYes')}
            </button>
            <button type="button" onClick={() => setAsking(false)}>
              {t('common.cancel')}
            </button>
          </p>
        </>
      ) : (
        <button type="button" onClick={() => setAsking(true)}>
          {t('users.reset')}
        </button>
      )}
      {reset.error && (
        <p role="alert" className="form-error">
          {errorMessage(t, reset.error)}
        </p>
      )}
    </section>
  );
}

function OneTimePassword({ response }: { response: TemporaryPasswordResponse }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="notice">
      <p>{t('users.oneTimeIntro', { username: response.user.username })}</p>
      <p>
        <code className="one-time-password" aria-label={t('users.oneTimePassword')}>
          {response.temporaryPassword}
        </code>
      </p>
      <p>{t('users.oneTimeHint')}</p>
    </div>
  );
}
