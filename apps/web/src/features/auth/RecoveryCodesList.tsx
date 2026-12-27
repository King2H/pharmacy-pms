import { useTranslation } from 'react-i18next';

/** Recovery codes, shown once: to print or write down and keep apart from the phone. */
export function RecoveryCodesList({ codes, username }: { codes: readonly string[]; username: string }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="recovery-codes-title" className="recovery-codes">
      <h2 id="recovery-codes-title">{t('twoStep.recoveryCodesTitle')}</h2>
      <p>{t('twoStep.recoveryCodesHelp', { username })}</p>
      <ol aria-label={t('twoStep.recoveryCodes')}>
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ol>
      <p className="no-print">
        <button type="button" onClick={() => window.print()}>
          {t('twoStep.printCodes')}
        </button>
      </p>
    </section>
  );
}
