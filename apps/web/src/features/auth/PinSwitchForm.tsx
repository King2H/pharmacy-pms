import { PIN_PATTERN } from '@pms/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../lib/errors.js';
import { FormField } from '../../components/FormField.js';
import { useSwitchUser } from './queries.js';
import { Button } from '../../components/ui/index.js';
import { formAlert } from '../../components/ui/styles.js';

/** Username and PIN: unlocks the terminal, or hands it to another user of the branch (`POST /auth/switch`). */
export function PinSwitchForm({
  username,
  submitLabel,
  onDone,
}: {
  username: string;
  submitLabel: string;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const switchUser = useSwitchUser();
  const { register, handleSubmit, formState, resetField } = useForm({ defaultValues: { username, pin: '' } });
  const onSubmit = handleSubmit((form) =>
    switchUser.mutate(
      { username: form.username.trim().toLowerCase(), pin: form.pin },
      { onSuccess: () => onDone?.(), onError: () => resetField('pin') },
    ),
  );
  return (
    <form className="m-0 flex flex-col gap-3" onSubmit={onSubmit} noValidate>
      {switchUser.error && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, switchUser.error)}
        </p>
      )}
      <FormField
        label={t('auth.username')}
        autoComplete="username"
        autoCapitalize="none"
        error={formState.errors.username && t('errors.required')}
        {...register('username', { required: true })}
      />
      <FormField
        label={t('auth.pin')}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        error={formState.errors.pin && t('errors.pinFormat')}
        {...register('pin', { required: true, pattern: PIN_PATTERN })}
      />
      <Button type="submit" variant="primary" disabled={switchUser.isPending}>
        {submitLabel}
      </Button>
    </form>
  );
}
