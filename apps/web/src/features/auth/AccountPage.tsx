import type { RecoveryCodes, SessionResponse } from '@pms/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { FormField } from '../../components/FormField.js';
import { errorMessage } from '../../lib/errors.js';
import { AddAuthenticator } from './AddAuthenticator.js';
import { RecoveryCodesList } from './RecoveryCodesList.js';
import { storeSession, useRenewRecoveryCodes, useSetUpTwoStep, useSignedIn, useTurnOffTwoStep } from './queries.js';

type Action = 'setUp' | 'renew' | 'turnOff' | null;

/** One's own account: two-step sign-in (#170). Each change asks for the password again. */
export function AccountPage() {
  const { t } = useTranslation();
  const session = useSignedIn();
  const [action, setAction] = useState<Action>(null);
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const { twoStep } = session;
  const close = () => setAction(null);
  const showCodes = (next: readonly string[]) => {
    setCodes(next);
    setAction(null);
  };

  return (
    <section aria-labelledby="account-title">
      <h1 id="account-title">{t('account.title')}</h1>
      <p>{t('auth.signedInAs', { name: session.user.fullName })}</p>
      <section aria-labelledby="two-step-section" className="product-form">
        <h2 id="two-step-section">{t('twoStep.sectionTitle')}</h2>
        <p role="status">
          {twoStep.enabled ? t('twoStep.statusOn', { count: twoStep.recoveryCodesLeft }) : t('twoStep.statusOff')}
        </p>
        {twoStep.required && <p>{t('twoStep.requiredForRoles')}</p>}
        {session.signIn === 'pin' ? (
          <p className="notice">{t('twoStep.needsPasswordSignIn')}</p>
        ) : codes ? (
          <>
            <RecoveryCodesList codes={codes} username={session.user.username} />
            <button type="button" className="primary no-print" onClick={() => setCodes(null)}>
              {t('twoStep.codesKept')}
            </button>
          </>
        ) : action === 'setUp' ? (
          <SetUp replacing={twoStep.enabled} onDone={showCodes} onCancel={close} />
        ) : action === 'renew' ? (
          <Renew onDone={showCodes} onCancel={close} />
        ) : action === 'turnOff' ? (
          <TurnOff onCancel={close} />
        ) : (
          <p className="actions">
            <button
              type="button"
              className={twoStep.enabled ? undefined : 'primary'}
              onClick={() => setAction('setUp')}
            >
              {twoStep.enabled ? t('twoStep.replaceApp') : t('twoStep.setUp')}
            </button>
            {twoStep.enabled && (
              <button type="button" onClick={() => setAction('renew')}>
                {t('twoStep.renewCodes')}
              </button>
            )}
            {twoStep.enabled && !twoStep.required && (
              <button type="button" onClick={() => setAction('turnOff')}>
                {t('twoStep.turnOff')}
              </button>
            )}
          </p>
        )}
      </section>
    </section>
  );
}

function PasswordForm({
  title,
  help,
  submit,
  withCode = false,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  title: string;
  help: string;
  submit: string;
  withCode?: boolean;
  pending: boolean;
  error: Error | null;
  onSubmit: (form: { password: string; code: string }) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { register, handleSubmit, formState } = useForm({ defaultValues: { password: '', code: '' } });
  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate aria-label={title}>
      <h3>{title}</h3>
      <p>{help}</p>
      {error && (
        <p role="alert" className="form-error">
          {errorMessage(t, error)}
        </p>
      )}
      <FormField
        label={t('auth.password')}
        type="password"
        autoComplete="current-password"
        autoFocus
        error={formState.errors.password && t('errors.required')}
        {...register('password', { required: true })}
      />
      {withCode && (
        <FormField
          label={t('twoStep.code')}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          error={formState.errors.code && t('twoStep.codeFormat')}
          {...register('code', { required: true, pattern: /^\s*\d{6}\s*$/ })}
        />
      )}
      <p className="actions">
        <button type="submit" className="primary" disabled={pending}>
          {submit}
        </button>
        <button type="button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </p>
    </form>
  );
}

function SetUp({
  replacing,
  onDone,
  onCancel,
}: {
  replacing: boolean;
  onDone: (codes: readonly string[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const setUp = useSetUpTwoStep();
  const confirmed = (result: RecoveryCodes & { session: SessionResponse }) => {
    storeSession(client, result.session);
    onDone(result.recoveryCodes);
  };
  if (setUp.data) {
    return (
      <>
        <AddAuthenticator setup={setUp.data} onConfirmed={confirmed} />
        <button type="button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </>
    );
  }
  return (
    <PasswordForm
      title={replacing ? t('twoStep.replaceApp') : t('twoStep.setUp')}
      help={replacing ? t('twoStep.replaceHelp') : t('twoStep.setUpHelp')}
      submit={t('twoStep.next')}
      pending={setUp.isPending}
      error={setUp.error}
      onSubmit={(form) => setUp.mutate({ password: form.password })}
      onCancel={onCancel}
    />
  );
}

function Renew({ onDone, onCancel }: { onDone: (codes: readonly string[]) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const renew = useRenewRecoveryCodes();
  return (
    <PasswordForm
      title={t('twoStep.renewCodes')}
      help={t('twoStep.renewHelp')}
      submit={t('twoStep.renewCodes')}
      pending={renew.isPending}
      error={renew.error}
      onSubmit={(form) =>
        renew.mutate({ password: form.password }, { onSuccess: (result) => onDone(result.recoveryCodes) })
      }
      onCancel={onCancel}
    />
  );
}

function TurnOff({ onCancel }: { onCancel: () => void }) {
  const { t } = useTranslation();
  const turnOff = useTurnOffTwoStep();
  return (
    <PasswordForm
      title={t('twoStep.turnOff')}
      help={t('twoStep.turnOffHelp')}
      submit={t('twoStep.turnOff')}
      withCode
      pending={turnOff.isPending}
      error={turnOff.error}
      onSubmit={(form) => turnOff.mutate({ password: form.password, code: form.code.trim() }, { onSuccess: onCancel })}
      onCancel={onCancel}
    />
  );
}
