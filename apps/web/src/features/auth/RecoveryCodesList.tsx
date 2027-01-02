import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/index.js';

/** Recovery codes, shown once: to print or write down and keep apart from the phone. */
export function RecoveryCodesList({ codes, username }: { codes: readonly string[]; username: string }) {
  const { t } = useTranslation();
  // While the codes are shown, printing the page prints only them (styles/base.css).
  useEffect(() => {
    document.body.dataset.printAlone = '';
    return () => {
      delete document.body.dataset.printAlone;
    };
  }, []);
  return (
    <section aria-labelledby="recovery-codes-title" data-print-alone-target="">
      <h2 id="recovery-codes-title">{t('twoStep.recoveryCodesTitle')}</h2>
      <p>{t('twoStep.recoveryCodesHelp', { username })}</p>
      <ol aria-label={t('twoStep.recoveryCodes')} className="columns-2 pl-7 font-[monospace] text-[1.05rem]">
        {codes.map((code) => (
          <li key={code} className="mb-[0.35rem]">
            <code>{code}</code>
          </li>
        ))}
      </ol>
      <p className="print:hidden">
        <Button onClick={() => window.print()}>{t('twoStep.printCodes')}</Button>
      </p>
    </section>
  );
}
