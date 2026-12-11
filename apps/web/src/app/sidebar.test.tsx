import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeApi, ok, on, session } from '../tests/fakeApi.js';
import { renderApp } from '../tests/renderApp.js';
import { PAGE_ICONS, SECTION_ICONS } from './menuIcons.js';
import { menu, PAGES, SECTIONS, sectionAt } from './navigation.js';

const ALL = PAGES.flatMap((page) => page.permission ?? []);

describe('Sidebar sections', () => {
  it('puts every page of the menu but Home in exactly one section', () => {
    const labels = SECTIONS.flatMap((section) => section.labels);
    expect(new Set(labels).size).toBe(labels.length);
    const { top, sections } = menu(ALL);
    expect(top.map((page) => page.label)).toEqual(['home']);
    expect(sections.flatMap((section) => section.pages)).toHaveLength(
      PAGES.filter((page) => page.inMenu !== false).length - 1,
    );
  });

  it('knows the section of a page and of the pages under it', () => {
    const { sections } = menu(ALL);
    expect(sectionAt('/stock-counts', sections)).toBe('inventory');
    expect(sectionAt('/stock-counts/123', sections)).toBe('inventory');
    expect(sectionAt('/payables/payments/new', sections)).toBe('finance');
    expect(sectionAt('/', sections)).toBeUndefined();
    // A page the user may not open names no section.
    expect(sectionAt('/users', menu([]).sections)).toBeUndefined();
  });

  it('opens the section of the current page, and remembers what the user opens and closes', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['inventory.adjust', 'purchasing.manage'] }))),
      on('GET', '/stock-counts', ok({ counts: [], total: 0 })),
    );
    const { unmount } = renderApp('/stock-counts');
    const user = userEvent.setup();
    const nav = await screen.findByRole('navigation', { name: 'Main menu' });
    const inventory = within(nav).getByRole('button', { name: 'Inventory' });
    const purchasing = within(nav).getByRole('button', { name: 'Purchasing' });
    expect(inventory).toHaveAttribute('aria-expanded', 'true');
    expect(within(nav).getByRole('link', { name: 'Stock counts' })).toHaveAttribute('aria-current', 'page');
    expect(purchasing).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).queryByRole('link', { name: 'Suppliers' })).not.toBeInTheDocument();
    await user.click(purchasing);
    expect(within(nav).getByRole('link', { name: 'Suppliers' })).toBeVisible();
    await user.click(inventory);
    expect(within(nav).queryByRole('link', { name: 'Stock counts' })).not.toBeInTheDocument();
    unmount();

    renderApp('/');
    const again = await screen.findByRole('navigation', { name: 'Main menu' });
    expect(within(again).getByRole('button', { name: 'Purchasing' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(again).getByRole('button', { name: 'Inventory' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('gives every page and section its own icon', () => {
    const pages = new Set(PAGES.filter((page) => page.inMenu !== false).map((page) => PAGE_ICONS[page.label]));
    expect(pages.size).toBe(PAGES.filter((page) => page.inMenu !== false).length);
    expect(new Set(SECTIONS.map((section) => SECTION_ICONS[section.id])).size).toBe(SECTIONS.length);
  });

  it('collapses to an icon rail that keeps every name, and remembers it', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['inventory.adjust', 'purchasing.manage'] }))),
      on('GET', '/stock-counts', ok({ counts: [], total: 0 })),
    );
    const { unmount } = renderApp('/stock-counts');
    const user = userEvent.setup();
    const nav = await screen.findByRole('navigation', { name: 'Main menu' });
    await user.click(screen.getByRole('button', { name: 'Collapse menu' }));

    expect(nav).toHaveClass('rail');
    // Names stay for screen readers and as tooltips; the page list of each section folds into its icon.
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('title', 'Home');
    const inventory = within(nav).getByRole('button', { name: 'Inventory' });
    expect(inventory).toHaveAttribute('title', 'Inventory');
    expect(inventory).toHaveClass('current');
    expect(inventory).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).queryByRole('link', { name: 'Stock counts' })).not.toBeInTheDocument();
    unmount();

    renderApp('/stock-counts');
    const again = await screen.findByRole('navigation', { name: 'Main menu' });
    expect(again).toHaveClass('rail');
    // Choosing a section in the rail brings the full menu back with that section open.
    await user.click(within(again).getByRole('button', { name: 'Purchasing' }));
    expect(again).not.toHaveClass('rail');
    expect(within(again).getByRole('link', { name: 'Suppliers' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Collapse menu' })).toBeInTheDocument();
  });
});
