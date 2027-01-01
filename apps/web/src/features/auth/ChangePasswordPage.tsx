import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@pms/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { FormField } from '../../components/FormField.js';
import { LanguageSwitch } from '../../components/LanguageSwitch.js';
import { useChangePassword, useLogout, useSetPreferences } from './queries.js';
import { Button } from '../../components/ui/index.js';
import { authCard, authScreen, authTitle, formAlert, linkButton } from '../../components/ui/styles.js';

/** Shown until a user who was given a one-time password chooses their own; nothing else can be opened. */
export function ChangePasswordPage() {
  const { t } = useTranslation();
  const change = useChangePassword();
  const logout = useLogout();
  const preferences = useSetPreferences();
  const { register, handleSubmit, formState } = useForm({ defaultValues: { currentPassword: '', newPassword: '' } });
  // The server's objections, shown under their fields (it checks the same rules again, and the current password).
  const serverIssue = (field: string) =>
    change.error instanceof ApiError ? change.error.issues.find((i) => i.path.includes(field)) : undefined;
  const wrongCurrent = serverIssue('currentPassword') !== undefined;
  const newIssue = serverIssue('newPassword');
  const newPasswordError = formState.errors.newPassword
    ? formState.errors.newPassword.type === 'validate'
      ? t('errors.samePassword')
      : t('errors.passwordTooShort')
    : newIssue && (newIssue.code === 'custom' ? t('errors.samePassword') : t('errors.passwordTooShort'));
  const onSubmit = handleSubmit((form) => change.mutate(form));
  return (
    <main id="content" className={authScreen}>
      <form className={authCard} onSubmit={onSubmit} noValidate aria-labelledby="password-title">
        <LanguageSwitch onSave={(language) => preferences.mutate({ language })} />
        <h1 id="password-title" className={authTitle}>
          {t('auth.changePasswordTitle')}
        </h1>
        <p className="m-0 text-body text-text">{t('auth.changePasswordHelp')}</p>
        {change.error && !wrongCurrent && !newIssue && (
          <p role="alert" className={`${formAlert} mb-0`}>
            {errorMessage(t, change.error)}
          </p>
        )}
        <FormField
          label={t('auth.currentPassword')}
          type="password"
          autoComplete="current-password"
          autoFocus
          error={wrongCurrent ? t('errors.wrongPassword') : formState.errors.currentPassword && t('errors.required')}
          {...register('currentPassword', { required: true })}
        />
        <FormField
          label={t('auth.newPassword')}
          type="password"
          autoComplete="new-password"
          hint={t('auth.newPasswordHint')}
          error={newPasswordError}
          {...register('newPassword', {
            required: true,
            minLength: PASSWORD_MIN_LENGTH,
            maxLength: PASSWORD_MAX_LENGTH,
            validate: (value, form) => value !== form.currentPassword,
          })}
        />
        <Button type="submit" variant="primary" disabled={change.isPending}>
          {t('auth.changePassword')}
        </Button>
        <button type="button" className={linkButton} onClick={() => logout.mutate(undefined)}>
          {t('nav.logout')}
        </button>
      </form>
    </main>
  );
}
