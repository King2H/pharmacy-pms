import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeApi, ok, on, session } from '../tests/fakeApi.js';
import { renderApp } from '../tests/renderApp.js';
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
});
