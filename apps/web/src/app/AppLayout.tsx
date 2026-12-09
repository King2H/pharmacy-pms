import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet } from 'react-router';
import { LanguageSwitch } from '../components/LanguageSwitch.js';
import { useLogout, useSetPreferences, useSignedIn } from '../features/auth/queries.js';
import { visiblePages } from './navigation.js';
import { SwitchUserDialog } from './SwitchUserDialog.js';

/** The signed-in frame: the sidebar shows only the pages this user may open (the same rule as the guards). */
export function AppLayout() {
  const { t, i18n } = useTranslation();
  const session = useSignedIn();
  const logout = useLogout();
  const preferences = useSetPreferences();
  const [switching, setSwitching] = useState(false);
  const closeSwitch = useCallback(() => setSwitching(false), []);
  const branch = i18n.language === 'am' ? session.branch.nameAm : session.branch.nameEn;

  return (
    <div className="layout">
      <a className="skip-link" href="#content">
        {t('common.skipToContent')}
      </a>
      <header className="topbar">
        <span className="brand">{t('common.appName')}</span>
        <span className="muted">
          {branch} · {t('auth.signedInAs', { name: session.user.fullName })}
        </span>
        <LanguageSwitch onSave={(language) => preferences.mutate({ language })} />
        <button type="button" onClick={() => setSwitching(true)} disabled={!session.user.hasPin}>
          {t('nav.switchUser')}
        </button>
        <button type="button" onClick={() => logout.mutate(undefined)}>
          {t('nav.logout')}
        </button>
      </header>
      <nav className="sidebar" aria-label={t('nav.main')}>
        <ul>
          {visiblePages(session.permissions).map((page) => (
            <li key={page.path}>
              <NavLink to={page.path} end={page.path === '/'}>
                {t(`nav.${page.label}`)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <main id="content" className="content" tabIndex={-1}>
        <Outlet />
      </main>
      {switching && <SwitchUserDialog onClose={closeSwitch} />}
    </div>
  );
}
