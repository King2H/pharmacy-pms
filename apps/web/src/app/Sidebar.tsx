import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react';
import { NavLink, useLocation } from 'react-router';
import { PAGE_ICONS, SECTION_ICONS } from './menuIcons.js';
import { menu, sectionAt, type SectionId } from './navigation.js';

const STORAGE_KEY = 'pms.sidebar.open';
const RAIL_KEY = 'pms.sidebar.rail';

/** Whether the menu is an icon rail, as the user left it on this computer. */
export function useRail(): [boolean, (rail: boolean) => void] {
  const [rail, setRail] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const change = useCallback((next: boolean) => {
    setRail(next);
    try {
      localStorage.setItem(RAIL_KEY, String(next));
    } catch {
      // Private browsing: the choice lasts until the page is reloaded.
    }
  }, []);
  return [rail, change];
}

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

/** An entry's icon and name. In the rail the name is read out and shown as a tooltip, not printed. */
function Entry({ icon: Icon, label, rail }: { icon: LucideIcon; label: string; rail: boolean }) {
  return (
    <>
      <Icon className="nav-icon" size={18} aria-hidden="true" />
      <span className={rail ? 'visually-hidden' : 'nav-label'}>{label}</span>
    </>
  );
}

interface SidebarProps {
  permissions: readonly string[];
  /** Icons only, to leave the room to the page. */
  rail: boolean;
  /** Leaves the rail, when a section is chosen there. */
  onExpand: () => void;
}

/**
 * The main menu: Home, then a collapsible section per area, each listing only the pages this user may open. Going to
 * a page opens its section; otherwise sections stay as the user left them on this computer.
 */
export function Sidebar({ permissions, rail, onExpand }: SidebarProps) {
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
  const toggle = (id: SectionId) => {
    if (rail) {
      // In the rail a section is an icon: choosing it brings the full menu back with that section open.
      onExpand();
      if (!open.has(id)) {
        const next = new Set(open).add(id);
        save(next);
        setOpen(next);
      }
      return;
    }
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      save(next);
      return next;
    });
  };
  return (
    <nav id="sidebar" className={rail ? 'sidebar rail' : 'sidebar'} aria-label={t('nav.main')}>
      <ul>
        {top.map((page) => (
          <li key={page.path}>
            <NavLink to={page.path} end={page.path === '/'} title={rail ? t(`nav.${page.label}`) : undefined}>
              <Entry icon={PAGE_ICONS[page.label]} label={t(`nav.${page.label}`)} rail={rail} />
            </NavLink>
          </li>
        ))}
        {sections.map((section) => {
          const expanded = !rail && open.has(section.id);
          const name = t(`nav.sections.${section.id}`);
          const Chevron = expanded ? ChevronDown : ChevronRight;
          const listId = `nav-section-${section.id}`;
          return (
            <li key={section.id} className="nav-section">
              <button
                type="button"
                className={section.id === current ? 'nav-section-toggle current' : 'nav-section-toggle'}
                aria-expanded={expanded}
                aria-controls={listId}
                title={rail ? name : undefined}
                onClick={() => toggle(section.id)}
              >
                <Entry icon={SECTION_ICONS[section.id]} label={name} rail={rail} />
                {!rail && <Chevron className="chevron" size={16} aria-hidden="true" />}
              </button>
              <ul id={listId} hidden={!expanded}>
                {section.pages.map((page) => (
                  <li key={page.path}>
                    <NavLink to={page.path} end={section.pages.some((other) => other.path.startsWith(`${page.path}/`))}>
                      <Entry icon={PAGE_ICONS[page.label]} label={t(`nav.${page.label}`)} rail={false} />
                    </NavLink>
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
