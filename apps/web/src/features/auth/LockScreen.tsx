import { useTranslation } from 'react-i18next';
import { useLogout, useSignedIn } from './queries.js';
import { PinSwitchForm } from './PinSwitchForm.js';
import { authCard, authScreen, authTitle, linkButton } from '../../components/ui/styles.js';

/** The terminal locked after being idle: only a PIN (the same or another user) or signing out goes on. */
export function LockScreen() {
  const { t, i18n } = useTranslation();
  const session = useSignedIn();
  const logout = useLogout();
  const branch = i18n.language === 'am' ? session.branch.nameAm : session.branch.nameEn;
  return (
    <main id="content" className={authScreen}>
      <section className={authCard} aria-labelledby="lock-title">
        <h1 id="lock-title" className={authTitle}>
          {t('auth.lockedTitle')}
        </h1>
        <p className="m-0 text-body text-text">{t('auth.lockedHelp')}</p>
        <p className="m-0 text-body text-text-muted">
          {t('common.branch')}: {branch}
        </p>
        <PinSwitchForm username={session.user.username} submitLabel={t('auth.unlock')} />
        <button type="button" className={linkButton} onClick={() => logout.mutate(undefined)}>
          {t('auth.signInWithPassword')}
        </button>
      </section>
    </main>
  );
}
