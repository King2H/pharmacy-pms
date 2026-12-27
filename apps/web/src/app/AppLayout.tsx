import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Link, Outlet } from 'react-router';
import { LanguageSwitch } from '../components/LanguageSwitch.js';
import { useLogout, useSetPreferences, useSignedIn } from '../features/auth/index.js';
import { StatusBanner } from '../features/system/index.js';
import { Sidebar, useRail } from './Sidebar.js';
import { SwitchUserDialog } from './SwitchUserDialog.js';

/** The signed-in frame: the sidebar shows only the pages this user may open (the same rule as the guards). */
export function AppLayout() {
  const { t, i18n } = useTranslation();
  const session = useSignedIn();
  const logout = useLogout();
  const preferences = useSetPreferences();
  const [switching, setSwitching] = useState(false);
  const [rail, setRail] = useRail();
  const expand = useCallback(() => setRail(false), [setRail]);
  const railLabel = rail ? t('nav.expandMenu') : t('nav.collapseMenu');
  const closeSwitch = useCallback(() => setSwitching(false), []);
  const branch = i18n.language === 'am' ? session.branch.nameAm : session.branch.nameEn;

  return (
    <div className={rail ? 'layout with-rail' : 'layout'}>
      <a className="skip-link" href="#content">
        {t('common.skipToContent')}
      </a>
      <header className="topbar">
        <button
          type="button"
          className="icon-button"
          aria-controls="sidebar"
          aria-label={railLabel}
          title={railLabel}
          onClick={() => setRail(!rail)}
        >
          {rail ? <PanelLeftOpen size={20} aria-hidden="true" /> : <PanelLeftClose size={20} aria-hidden="true" />}
        </button>
        <span className="brand">{t('common.appName')}</span>
        <span className="muted">
          {branch} · {t('auth.signedInAs', { name: session.user.fullName })}
        </span>
        <LanguageSwitch onSave={(language) => preferences.mutate({ language })} />
        <Link to="/account">{t('nav.account')}</Link>
        <button type="button" onClick={() => setSwitching(true)} disabled={!session.user.hasPin}>
          {t('nav.switchUser')}
        </button>
        <button type="button" onClick={() => logout.mutate(undefined)}>
          {t('nav.logout')}
        </button>
      </header>
      <Sidebar permissions={session.permissions} rail={rail} onExpand={expand} />
      <main id="content" className="content" tabIndex={-1}>
        <StatusBanner enabled={session.permissions.includes('backups.manage')} />
        <Outlet />
      </main>
      {switching && <SwitchUserDialog onClose={closeSwitch} />}
    </div>
  );
}
