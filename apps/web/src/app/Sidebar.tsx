import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react';
import { NavLink, useLocation } from 'react-router';
import { focusRing } from '../components/ui/styles.js';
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

const entry = `m-0 flex w-full min-h-control items-center gap-2.5 rounded border-0 border-s-3 py-2 no-underline ${focusRing}`;
const place = (rail: boolean) => (rail ? 'justify-center px-0' : 'px-3');

/** The page shown: a subtle green with a bar at the start, so it is marked by more than colour. */
const pageStyle =
  (rail: boolean) =>
  ({ isActive }: { isActive: boolean }) =>
    `${entry} ${place(rail)} text-body ${isActive ? 'border-primary bg-primary-subtle font-semibold text-primary' : 'border-transparent bg-transparent text-text hover:bg-surface-subtle'}`;

/** A section's name, quieter than its pages. In the rail, the section of the page shown is filled, as no bar fits. */
function sectionStyle(rail: boolean, current: boolean): string {
  const look = current
    ? rail
      ? 'border-transparent bg-primary text-on-primary hover:bg-primary-hover'
      : 'border-transparent bg-transparent text-primary hover:bg-surface-subtle'
    : `border-transparent bg-transparent hover:bg-surface-subtle ${rail ? 'text-text' : 'text-text-muted'}`;
  return `${entry} ${place(rail)} cursor-pointer text-small font-semibold tracking-wide uppercase ${look}`;
}

/** An entry's icon and name. In the rail the name is read out and shown as a tooltip, not printed. */
function Entry({ icon: Icon, label, rail }: { icon: LucideIcon; label: string; rail: boolean }) {
  return (
    <>
      <Icon className="shrink-0" size={18} aria-hidden="true" />
      {rail ? (
        <span className="visually-hidden">{label}</span>
      ) : (
        <span className="min-w-0 flex-1 text-start">{label}</span>
      )}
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
    <nav
      id="sidebar"
      className="overflow-y-auto border-r border-border bg-surface max-sm:max-h-[40vh] max-sm:border-r-0 max-sm:border-b print:hidden"
      aria-label={t('nav.main')}
    >
      <ul className={rail ? 'm-0 list-none px-1 py-2' : 'm-0 list-none p-2'}>
        {top.map((entry) => (
          <li key={entry.path}>
            <NavLink
              to={entry.path}
              end={entry.path === '/'}
              title={rail ? t(`nav.${entry.label}`) : undefined}
              className={pageStyle(rail)}
            >
              <Entry icon={PAGE_ICONS[entry.label]} label={t(`nav.${entry.label}`)} rail={rail} />
            </NavLink>
          </li>
        ))}
        {sections.map((section) => {
          const expanded = !rail && open.has(section.id);
          const name = t(`nav.sections.${section.id}`);
          const Chevron = expanded ? ChevronDown : ChevronRight;
          const listId = `nav-section-${section.id}`;
          return (
            <li key={section.id} className="mt-1">
              <button
                type="button"
                className={sectionStyle(rail, section.id === current)}
                aria-expanded={expanded}
                aria-controls={listId}
                title={rail ? name : undefined}
                onClick={() => toggle(section.id)}
              >
                <Entry icon={SECTION_ICONS[section.id]} label={name} rail={rail} />
                {!rail && <Chevron className="ms-auto shrink-0" size={16} aria-hidden="true" />}
              </button>
              <ul id={listId} hidden={!expanded} className="m-0 list-none p-0 ps-2">
                {section.pages.map((page) => (
                  <li key={page.path}>
                    <NavLink
                      to={page.path}
                      end={section.pages.some((other) => other.path.startsWith(`${page.path}/`))}
                      className={pageStyle(false)}
                    >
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
