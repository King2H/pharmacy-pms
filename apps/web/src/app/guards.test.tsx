import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeApi, ok, on, session } from '../tests/fakeApi.js';
import { menuLink } from '../tests/menu.js';
import { renderApp } from '../tests/renderApp.js';
import { PAGES, visiblePages } from './navigation.js';

const ADMIN = PAGES.flatMap((page) => page.permission ?? []);

function signedInWith(permissions: Parameters<typeof session>[0]['permissions']) {
  return fakeApi(
    on('GET', '/auth/session', ok(session({ permissions }))),
    on('GET', '/users', ok([])),
    on('GET', '/roles', ok([])),
  );
}

describe('Navigation rule', () => {
  it('shows a page without a permission to everyone, and the others only with theirs', () => {
    expect(visiblePages([]).map((p) => p.path)).toEqual(['/', '/products']);
    expect(visiblePages(['audit.view']).map((p) => p.path)).toEqual([
      '/',
      '/products',
      '/audit',
      '/reports/exceptions',
    ]);
    expect(visiblePages(ADMIN)).toHaveLength(PAGES.filter((page) => page.inMenu !== false).length);
  });

  it('keeps pages reached from another page (forms) out of the sidebar', () => {
    expect(visiblePages(ADMIN).map((p) => p.path)).not.toContain('/products/new');
  });
});

describe('Route guards and sidebar', () => {
  it('lists in the sidebar only the pages the user may open', async () => {
    signedInWith(['roles.manage']);
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Main menu' });
    // Sections a user may open a page of, and nothing else; closed until opened.
    expect(within(nav).getAllByRole('button')).toHaveLength(2);
    expect(within(nav).getByRole('button', { name: 'Catalogue' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).getByRole('button', { name: 'Administration' })).toBeInTheDocument();
    const user = userEvent.setup();
    await menuLink(user, 'Catalogue', 'Products');
    await menuLink(user, 'Administration', 'Roles');
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Home', 'Products', 'Roles']);
  });

  it('refuses a page typed in the address bar without its permission, without asking the API for it', async () => {
    const calls = signedInWith([]);
    renderApp('/users');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to open this page.');
    expect(calls.some((c) => c.path.startsWith('/users'))).toBe(false);
  });

  it('opens the page with the permission, from the sidebar and by keyboard', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['users.manage'] }))),
      on(
        'GET',
        '/users',
        ok([
          {
            id: '00000000-0000-4000-8000-000000000002',
            username: 'almaz',
            fullName: 'Almaz Tesfaye',
            qualification: 'pharmacist',
            professionalLicenceNo: 'PH-1',
            language: 'am',
            isActive: true,
            hasPin: true,
            mustChangePassword: false,
            lockedUntil: null,
            roleIds: [],
            branchIds: [],
          },
        ]),
      ),
      on('GET', '/roles', ok([])),
    );
    const { router } = renderApp('/');
    const user = userEvent.setup();
    const link = await menuLink(user, 'Administration', 'Users');
    link.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('cell', { name: 'Almaz Tesfaye' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/users');
    expect(link).toHaveAttribute('aria-current', 'page');
  });

  it('answers an unknown address inside the app with "no such page"', async () => {
    signedInWith([]);
    renderApp('/nowhere');
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no such page.');
  });
});
