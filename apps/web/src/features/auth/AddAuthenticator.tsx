import type { RecoveryCodes, SessionResponse, TwoStepSetup } from '@pms/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { QrCode } from '../../components/QrCode.js';
import { FormField } from '../../components/FormField.js';
import { errorMessage } from '../../lib/errors.js';
import { useConfirmTwoStep } from './queries.js';
import { Button } from '../../components/ui/index.js';
import { formAlert, secretCode } from '../../components/ui/styles.js';

/** The secret in groups of four, easier to type into an app that cannot scan. */
const grouped = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret;

/**
 * Step two of setting up: the app is added from the QR code (or the secret typed in), and its first code confirms
 * it. Until then the old app, if any, keeps working.
 */
export function AddAuthenticator({
  setup,
  onConfirmed,
}: {
  setup: TwoStepSetup;
  onConfirmed: (result: RecoveryCodes & { session: SessionResponse }) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirmTwoStep();
  const { register, handleSubmit, formState } = useForm({ defaultValues: { code: '' } });
  const onSubmit = handleSubmit((form) => confirm.mutate({ code: form.code.trim() }, { onSuccess: onConfirmed }));
  return (
    <form onSubmit={onSubmit} noValidate aria-labelledby="add-app-title" className="m-0 flex flex-col gap-3">
      <h2 id="add-app-title" className="m-0 text-section font-semibold text-text">
        {t('twoStep.addAppTitle')}
      </h2>
      <p className="m-0 text-body text-text">{t('twoStep.addAppHelp')}</p>
      <QrCode value={setup.uri} label={t('twoStep.qrLabel')} />
      <p className="m-0 text-body text-text">
        {t('twoStep.secretIntro')}{' '}
        <code className={secretCode} aria-label={t('twoStep.secret')}>
          {grouped(setup.secret)}
        </code>
      </p>
      {confirm.error && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, confirm.error)}
        </p>
      )}
      <FormField
        label={t('twoStep.firstCode')}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        error={formState.errors.code && t('twoStep.codeFormat')}
        {...register('code', { required: true, pattern: /^\s*\d{6}\s*$/ })}
      />
      <Button type="submit" variant="primary" disabled={confirm.isPending}>
        {t('twoStep.confirmApp')}
      </Button>
    </form>
  );
}
