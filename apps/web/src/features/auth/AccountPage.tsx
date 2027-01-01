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
import { Button, Notice, PageContainer, PageHeader } from '../../components/ui/index.js';
import { formAlert, formPanel } from '../../components/ui/styles.js';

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
    <PageContainer>
      <section aria-labelledby="account-title">
        <PageHeader
          title={<span id="account-title">{t('account.title')}</span>}
          description={t('auth.signedInAs', { name: session.user.fullName })}
        />
        <section aria-labelledby="two-step-section" className={`${formPanel} flex max-w-2xl flex-col gap-4`}>
          <h2 id="two-step-section" className="m-0 text-section font-semibold text-text">
            {t('twoStep.sectionTitle')}
          </h2>
          <p role="status" className="m-0 text-body text-text">
            {twoStep.enabled ? t('twoStep.statusOn', { count: twoStep.recoveryCodesLeft }) : t('twoStep.statusOff')}
          </p>
          {twoStep.required && <p className="m-0 text-body text-text">{t('twoStep.requiredForRoles')}</p>}
          {session.signIn === 'pin' ? (
            <Notice tone="warning" standing>
              {t('twoStep.needsPasswordSignIn')}
            </Notice>
          ) : codes ? (
            <>
              <RecoveryCodesList codes={codes} username={session.user.username} />
              <div className="print:hidden">
                <Button variant="primary" onClick={() => setCodes(null)}>
                  {t('twoStep.codesKept')}
                </Button>
              </div>
            </>
          ) : action === 'setUp' ? (
            <SetUp replacing={twoStep.enabled} onDone={showCodes} onCancel={close} />
          ) : action === 'renew' ? (
            <Renew onDone={showCodes} onCancel={close} />
          ) : action === 'turnOff' ? (
            <TurnOff onCancel={close} />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant={twoStep.enabled ? 'secondary' : 'primary'} onClick={() => setAction('setUp')}>
                {twoStep.enabled ? t('twoStep.replaceApp') : t('twoStep.setUp')}
              </Button>
              {twoStep.enabled && <Button onClick={() => setAction('renew')}>{t('twoStep.renewCodes')}</Button>}
              {twoStep.enabled && !twoStep.required && (
                <Button onClick={() => setAction('turnOff')}>{t('twoStep.turnOff')}</Button>
              )}
            </div>
          )}
        </section>
      </section>
    </PageContainer>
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
    <form className="m-0 flex flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate aria-label={title}>
      <h3 className="m-0 text-body font-semibold text-text">{title}</h3>
      <p className="m-0 text-body text-text">{help}</p>
      {error && (
        <p role="alert" className={`${formAlert} mb-0`}>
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
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={pending}>
          {submit}
        </Button>
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
      </div>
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
        <div>
          <Button onClick={onCancel}>{t('common.cancel')}</Button>
        </div>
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
