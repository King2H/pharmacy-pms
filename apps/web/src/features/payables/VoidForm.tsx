import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input } from '../../components/ui/index.js';
import { fieldLabel, fieldStack, formPanel } from '../../components/ui/styles.js';

/** Asks why a payment or credit note is voided, then voids it. */
export function VoidForm({
  busy,
  onVoid,
  onKeep,
}: {
  busy: boolean;
  onVoid: (reason: string) => void;
  onKeep: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState('');
  return (
    <form
      className={formPanel}
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim()) onVoid(reason.trim());
      }}
    >
      <div className={`${fieldStack} mb-4 max-w-xl`}>
        <label htmlFor={id} className={fieldLabel}>
          {t('payables.voidReason')}
        </label>
        <Input id={id} maxLength={500} value={reason} autoFocus onChange={(event) => setReason(event.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" disabled={!reason.trim() || busy}>
          {t('payables.confirmVoid')}
        </Button>
        <Button onClick={onKeep}>{t('payables.keep')}</Button>
      </div>
    </form>
  );
}
