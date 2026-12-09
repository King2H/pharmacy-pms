import { useTranslation } from 'react-i18next';
import { useLogout, useSignedIn } from './queries.js';
import { PinSwitchForm } from './PinSwitchForm.js';

/** The terminal locked after being idle: only a PIN (the same or another user) or signing out goes on. */
export function LockScreen() {
  const { t, i18n } = useTranslation();
  const session = useSignedIn();
  const logout = useLogout();
  const branch = i18n.language === 'am' ? session.branch.nameAm : session.branch.nameEn;
  return (
    <main id="content" className="auth-screen">
      <section className="auth-card" aria-labelledby="lock-title">
        <h1 id="lock-title">{t('auth.lockedTitle')}</h1>
        <p>{t('auth.lockedHelp')}</p>
        <p className="muted">
          {t('common.branch')}: {branch}
        </p>
        <PinSwitchForm username={session.user.username} submitLabel={t('auth.unlock')} />
        <button type="button" className="link" onClick={() => logout.mutate(undefined)}>
          {t('auth.signInWithPassword')}
        </button>
      </section>
    </main>
  );
}
