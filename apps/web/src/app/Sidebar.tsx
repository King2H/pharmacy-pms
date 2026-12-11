import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation } from 'react-router';
import { menu, sectionAt, type SectionId } from './navigation.js';

const STORAGE_KEY = 'pms.sidebar.open';

function save(open: Set<SectionId>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...open]));
  } catch {
    // Private browsing: the choice lasts until the page is reloaded.
  }
}

function remembered(): Set<SectionId> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return new Set(Array.isArray(value) ? (value as SectionId[]) : []);
  } catch {
    return new Set();
  }
}

/**
 * The main menu: Home, then a collapsible section per area, each listing only the pages this user may open. Going to
 * a page opens its section; otherwise sections stay as the user left them on this computer.
 */
export function Sidebar({ permissions }: { permissions: readonly string[] }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(remembered);
  const { top, sections } = menu(permissions);
  const current = sectionAt(pathname, sections);
  const [opened, setOpened] = useState<SectionId | undefined>(undefined);
  if (current !== opened) {
    // Arriving in a section opens it (adjusted while rendering, so the page never shows it closed).
    setOpened(current);
    if (current && !open.has(current)) {
      const next = new Set(open).add(current);
      save(next);
      setOpen(next);
    }
  }
  const toggle = (id: SectionId) =>
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      save(next);
      return next;
    });
  return (
    <nav className="sidebar" aria-label={t('nav.main')}>
      <ul>
        {top.map((page) => (
          <li key={page.path}>
            <NavLink to={page.path} end={page.path === '/'}>
              {t(`nav.${page.label}`)}
            </NavLink>
          </li>
        ))}
        {sections.map((section) => {
          const expanded = open.has(section.id);
          const listId = `nav-section-${section.id}`;
          return (
            <li key={section.id} className="nav-section">
              <button
                type="button"
                className={section.id === current ? 'nav-section-toggle current' : 'nav-section-toggle'}
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={() => toggle(section.id)}
              >
                <span>{t(`nav.sections.${section.id}`)}</span>
                <span className="chevron" aria-hidden="true">
                  {expanded ? '▾' : '▸'}
                </span>
              </button>
              <ul id={listId} hidden={!expanded}>
                {section.pages.map((page) => (
                  <li key={page.path}>
                    <NavLink to={page.path}>{t(`nav.${page.label}`)}</NavLink>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
