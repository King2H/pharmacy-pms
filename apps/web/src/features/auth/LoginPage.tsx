import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { FormField } from '../../components/FormField.js';
import { LanguageSwitch } from '../../components/LanguageSwitch.js';
import { useLogin } from './queries.js';
import { Button } from '../../components/ui/index.js';
import { authCard, authScreen, authTitle, formAlert } from '../../components/ui/styles.js';

interface LoginForm {
  username: string;
  password: string;
  branchCode: string;
}

/** Sign in with username and password. Asks for the branch code only when the user works in several. */
export function LoginPage() {
  const { t } = useTranslation();
  const login = useLogin();
  const [askBranch, setAskBranch] = useState(false);
  const { register, handleSubmit, formState } = useForm<LoginForm>({
    defaultValues: { username: '', password: '', branchCode: '' },
  });

  const onSubmit = handleSubmit((form) =>
    login.mutate(
      {
        username: form.username.trim().toLowerCase(),
        password: form.password,
        ...(askBranch && form.branchCode ? { branchCode: form.branchCode.trim().toUpperCase() } : {}),
      },
      {
        onError: (error) => {
          if (error instanceof ApiError && error.details.reason === 'choose_branch') setAskBranch(true);
        },
      },
    ),
  );

  // Being asked for the branch is not a failure: the prompt below says what to do.
  const needsBranch = login.error instanceof ApiError && login.error.details.reason === 'choose_branch';

  return (
    <main id="content" className={authScreen}>
      <form className={authCard} onSubmit={onSubmit} noValidate aria-labelledby="login-title">
        <LanguageSwitch />
        <h1 id="login-title" className={authTitle}>
          {t('auth.signInTitle')}
        </h1>
        {login.error && !needsBranch && (
          <p role="alert" className={`${formAlert} mb-0`}>
            {errorMessage(t, login.error)}
          </p>
        )}
        <FormField
          label={t('auth.username')}
          autoComplete="username"
          autoCapitalize="none"
          autoFocus
          error={formState.errors.username && t('errors.required')}
          {...register('username', { required: true })}
        />
        <FormField
          label={t('auth.password')}
          type="password"
          autoComplete="current-password"
          error={formState.errors.password && t('errors.required')}
          {...register('password', { required: true })}
        />
        {askBranch && (
          <>
            <p role="status" className="m-0 text-body text-text">
              {t('auth.chooseBranch')}
            </p>
            <FormField
              label={t('auth.branchCode')}
              autoFocus
              error={formState.errors.branchCode && t('errors.required')}
              {...register('branchCode', { required: true })}
            />
          </>
        )}
        <Button type="submit" variant="primary" disabled={login.isPending}>
          {t('auth.signIn')}
        </Button>
      </form>
    </main>
  );
}
