import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { PinSwitchForm } from '../features/auth/PinSwitchForm.js';

/** Hands the terminal to another user of the branch. Escape closes it; focus returns to the opener. */
export function SwitchUserDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [onClose]);
  return (
    <div className="backdrop">
      <div role="dialog" aria-modal="true" aria-labelledby="switch-title" className="dialog">
        <h2 id="switch-title">{t('auth.switchTitle')}</h2>
        <p>{t('auth.switchHelp')}</p>
        <PinSwitchForm username="" submitLabel={t('auth.switch')} onDone={onClose} />
        <button type="button" className="link" onClick={onClose}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}
