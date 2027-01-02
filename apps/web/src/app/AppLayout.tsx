import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Outlet } from 'react-router';
import { LanguageSwitch } from '../components/LanguageSwitch.js';
import { Button, ButtonLink } from '../components/ui/index.js';
import { focusRing } from '../components/ui/styles.js';
import { useLogout, useSetPreferences, useSignedIn } from '../features/auth/index.js';
import { StatusBanner } from '../features/system/index.js';
import { Sidebar, useRail } from './Sidebar.js';
import { SwitchUserDialog } from './SwitchUserDialog.js';

/** The frame: the top bar across, then the menu and the page, each scrolling on its own; one column when narrow. */
const frame =
  'grid h-screen grid-rows-[auto_minmax(0,1fr)] max-sm:grid-cols-[minmax(0,1fr)] max-sm:grid-rows-[auto_auto_minmax(0,1fr)] print:block print:h-auto';
/** Off screen until it has focus, then in the top corner above everything. */
const skipLink = `sr-only print:hidden focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-10 focus:rounded focus:bg-surface focus:px-4 focus:py-2 focus:text-body focus:text-link ${focusRing}`;
const withMenu = 'grid-cols-[220px_minmax(0,1fr)]';
const withRail = 'grid-cols-[56px_minmax(0,1fr)]';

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
    <div className={`${frame} ${rail ? withRail : withMenu}`}>
      <a className={skipLink} href="#content">
        {t('common.skipToContent')}
      </a>
      <header className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-4 py-2 md:flex-nowrap print:hidden">
        <button
          type="button"
          className={`m-0 inline-flex size-control shrink-0 items-center justify-center rounded border border-transparent bg-transparent p-0 text-text hover:border-border ${focusRing}`}
          aria-controls="sidebar"
          aria-label={railLabel}
          title={railLabel}
          onClick={() => setRail(!rail)}
        >
          {rail ? <PanelLeftOpen size={20} aria-hidden="true" /> : <PanelLeftClose size={20} aria-hidden="true" />}
        </button>
        <span className="shrink-0 text-body font-semibold text-text">{t('common.appName')}</span>
        <span className="mr-auto min-w-0 text-body text-text-muted md:flex-1">
          {branch} · {t('auth.signedInAs', { name: session.user.fullName })}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 md:shrink-0">
          <LanguageSwitch onSave={(language) => preferences.mutate({ language })} />
          <ButtonLink to="/account" variant="quiet">
            {t('nav.account')}
          </ButtonLink>
          <Button onClick={() => setSwitching(true)} disabled={!session.user.hasPin}>
            {t('nav.switchUser')}
          </Button>
          <Button onClick={() => logout.mutate(undefined)}>{t('nav.logout')}</Button>
        </div>
      </header>
      <Sidebar permissions={session.permissions} rail={rail} onExpand={expand} />
      {/* Zoomed in (200% and more on a counter PC) or a narrow window: the padding narrows; the frame turns to one
          column itself, so that nothing but a wide table scrolls sideways (WCAG 1.4.10, #173). */}
      <main id="content" className="min-w-0 overflow-auto p-4 sm:px-6" tabIndex={-1}>
        <StatusBanner enabled={session.permissions.includes('backups.manage')} />
        <Outlet />
      </main>
      {switching && <SwitchUserDialog onClose={closeSwitch} />}
    </div>
  );
}
