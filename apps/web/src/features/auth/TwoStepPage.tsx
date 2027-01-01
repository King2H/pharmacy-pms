import type { RecoveryCodes, SessionResponse } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { FormField } from '../../components/FormField.js';
import { LanguageSwitch } from '../../components/LanguageSwitch.js';
import { errorMessage } from '../../lib/errors.js';
import { AddAuthenticator } from './AddAuthenticator.js';
import { RecoveryCodesList } from './RecoveryCodesList.js';
import { storeSession, useLogout, useSetUpTwoStep, useSignedIn, useVerifyTwoStep } from './queries.js';
import { Button } from '../../components/ui/index.js';
import { authCard, authScreen, authTitle, formAlert, linkButton } from '../../components/ui/styles.js';

/**
 * The second step of a sign-in (#170): the code from the authenticator app (or a recovery code), or, for a user
 * who must use two-step sign-in and has not yet, setting it up. Nothing else opens until it is done; the server
 * ends the waiting session after 10 minutes.
 */
export function TwoStepPage() {
  const { t } = useTranslation();
  const session = useSignedIn();
  const logout = useLogout();
  return (
    <main id="content" className={authScreen}>
      <div className={authCard}>
        <LanguageSwitch />
        {session.secondFactor === 'setup' ? <SetUpAtSignIn /> : <EnterCode />}
        <button type="button" className={linkButton} onClick={() => logout.mutate(undefined)}>
          {t('nav.logout')}
        </button>
      </div>
    </main>
  );
}

function EnterCode() {
  const { t } = useTranslation();
  const verify = useVerifyTwoStep();
  const [recovery, setRecovery] = useState(false);
  const { register, handleSubmit, formState, reset } = useForm({ defaultValues: { code: '' } });
  const onSubmit = handleSubmit((form) =>
    verify.mutate(recovery ? { recoveryCode: form.code } : { code: form.code.trim() }),
  );
  const toggle = () => {
    setRecovery(!recovery);
    reset();
    verify.reset();
  };
  return (
    <form className="m-0 flex flex-col gap-3" onSubmit={onSubmit} noValidate aria-labelledby="two-step-title">
      <h1 id="two-step-title" className={authTitle}>
        {t('twoStep.title')}
      </h1>
      <p className="m-0 text-body text-text">{recovery ? t('twoStep.recoveryHelp') : t('twoStep.codeHelp')}</p>
      {verify.error && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, verify.error)}
        </p>
      )}
      {recovery ? (
        <FormField
          key="recovery"
          label={t('twoStep.recoveryCode')}
          autoComplete="off"
          autoCapitalize="characters"
          autoFocus
          error={formState.errors.code && t('errors.required')}
          {...register('code', { required: true })}
        />
      ) : (
        <FormField
          key="code"
          label={t('twoStep.code')}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          error={formState.errors.code && t('twoStep.codeFormat')}
          {...register('code', { required: true, pattern: /^\s*\d{6}\s*$/ })}
        />
      )}
      <Button type="submit" variant="primary" disabled={verify.isPending}>
        {t('twoStep.continue')}
      </Button>
      <button type="button" className={linkButton} onClick={toggle}>
        {recovery ? t('twoStep.useApp') : t('twoStep.useRecoveryCode')}
      </button>
    </form>
  );
}

/**
 * First sign-in of a user who must use two-step sign-in: a secret is made at once (the password was just typed),
 * the app is added and confirmed, and the recovery codes are shown. The session opens only when the user says they
 * have kept them, so the codes are not lost to the screen moving on.
 */
function SetUpAtSignIn() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const session = useSignedIn();
  const setUp = useSetUpTwoStep();
  const [done, setDone] = useState<(RecoveryCodes & { session: SessionResponse }) | null>(null);
  const start = setUp.mutate;
  useEffect(() => start({}), [start]);

  if (done) {
    return (
      <>
        <h1 className={authTitle}>{t('twoStep.setUpTitle')}</h1>
        <RecoveryCodesList codes={done.recoveryCodes} username={session.user.username} />
        <div className="flex flex-col print:hidden">
          <Button variant="primary" onClick={() => storeSession(client, done.session)}>
            {t('twoStep.codesKept')}
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <h1 className={authTitle}>{t('twoStep.setUpTitle')}</h1>
      <p className="m-0 text-body text-text">{t('twoStep.setUpRequired')}</p>
      {setUp.error && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, setUp.error)}
        </p>
      )}
      {setUp.isPending && (
        <p role="status" className="m-0 text-body text-text-muted">
          {t('common.loading')}
        </p>
      )}
      {setUp.data && <AddAuthenticator setup={setUp.data} onConfirmed={setDone} />}
    </>
  );
}
