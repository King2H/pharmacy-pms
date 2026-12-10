import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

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
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim()) onVoid(reason.trim());
      }}
    >
      <div className="field">
        <label htmlFor={id}>{t('payables.voidReason')}</label>
        <input id={id} maxLength={500} value={reason} autoFocus onChange={(event) => setReason(event.target.value)} />
      </div>
      <button type="submit" className="primary" disabled={!reason.trim() || busy}>
        {t('payables.confirmVoid')}
      </button>{' '}
      <button type="button" onClick={onKeep}>
        {t('payables.keep')}
      </button>
    </form>
  );
}
