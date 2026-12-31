import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../components/ui/index.js';
import { PinSwitchForm } from '../features/auth/index.js';

/** Hands the terminal to another user of the branch. Escape closes it; focus returns to the opener. */
export function SwitchUserDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog open onClose={onClose} title={t('auth.switchTitle')}>
      <div className="flex flex-col gap-3">
        <p className="m-0">{t('auth.switchHelp')}</p>
        <PinSwitchForm username="" submitLabel={t('auth.switch')} onDone={onClose} />
        <Button variant="quiet" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </Dialog>
  );
}
