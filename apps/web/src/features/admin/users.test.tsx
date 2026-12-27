import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Role, User } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const branchId = '00000000-0000-4000-8000-0000000000b1';
const role = (n: number, code: string, nameEn: string, isActive = true): Role => ({
  id: uuid(n),
  code,
  nameEn,
  nameAm: nameEn,
  isActive,
  permissions: [],
  adjustmentLimit: null,
  discountLimitPercent: null,
});
const administrator = role(11, 'administrator', 'Administrator');
const cashier = role(12, 'cashier', 'Cashier');
const pharmacist = role(13, 'pharmacist', 'Pharmacist');
const retired = role(14, 'old', 'Retired role', false);
const user = (n: number, username: string, fullName: string, overrides: Partial<User> = {}): User => ({
  id: uuid(n),
  username,
  fullName,
  qualification: 'none',
  professionalLicenceNo: null,
  language: 'am',
  isActive: true,
  hasPin: false,
  mustChangePassword: false,
  lockedUntil: null,
  roleIds: [],
  branchIds: [branchId],
  ...overrides,
});
const admin = user(1, 'admin', 'Negassi Hafte', { roleIds: [administrator.id] });
const selam = user(2, 'selam', 'Selam Bekele', { roleIds: [cashier.id], lockedUntil: '2099-01-01T00:00:00.000Z' });

const sent = (calls: Call[], method: string, path: string) =>
  calls.filter((call) => call.method === method && call.path === path).map((call) => call.body);
const manager = (...more: Parameters<typeof fakeApi>) =>
  fakeApi(
    on('GET', '/auth/session', ok(session({ permissions: ['users.manage'] }))),
    on('GET', '/roles', ok([administrator, cashier, pharmacist, retired])),
    ...more,
  );

describe('users', () => {
  it('finds users by what is typed, from the server, and opens one', async () => {
    const calls = manager(
      on('GET', '/users', (call: Call) =>
        ok(new URLSearchParams(call.path.split('?')[1]).get('search') === 'sel' ? [selam] : [admin, selam]),
      ),
    );
    const { router } = renderApp('/users');
    const user = userEvent.setup();
    expect(await screen.findByRole('link', { name: 'admin' })).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /selam/ })).getByText('Locked out')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Search by username or name'), 'sel');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'admin' })).not.toBeInTheDocument());
    expect(calls.some((call) => call.path === '/users?search=sel')).toBe(true);
    expect(router.state.location.search).toBe('?q=sel');
    await user.click(screen.getByRole('link', { name: 'selam' }));
    expect(await screen.findByRole('heading', { name: 'Selam Bekele' })).toBeInTheDocument();
  });

  it('adds a cashier at the signed-in branch and shows the one-time password once', async () => {
    let tries = 0;
    const calls = manager(
      on('GET', '/users', ok([admin])),
      on('POST', '/users', () =>
        ++tries === 1
          ? fail(409, 'ALREADY_EXISTS', { field: 'username' })
          : { status: 201, body: { user: selam, temporaryPassword: 'kebede-tena-7741' } },
      ),
    );
    renderApp('/users/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add user' }));
    expect(screen.getByLabelText('Username')).toHaveAccessibleDescription(/3 to 32 lower-case letters/);
    expect(screen.queryByRole('checkbox', { name: 'Retired role' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Username'), 'Selam');
    await user.type(screen.getByLabelText('Full name'), 'Selam Bekele');
    await user.selectOptions(screen.getByLabelText('Language of the app'), 'en');
    await user.click(screen.getByRole('checkbox', { name: 'Cashier' }));
    expect(screen.getByText('Works at: Bole')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(await screen.findByText('That username is taken.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add user' }));

    expect(await screen.findByRole('heading', { name: 'Selam Bekele can now sign in' })).toBeInTheDocument();
    expect(screen.getByLabelText('One-time password')).toHaveTextContent('kebede-tena-7741');
    expect(sent(calls, 'POST', '/users').at(-1)).toEqual({
      username: 'selam',
      fullName: 'Selam Bekele',
      language: 'en',
      qualification: 'none',
      professionalLicenceNo: null,
      roleIds: [cashier.id],
      branchIds: [branchId],
    });
  });

  it('asks a pharmacist for the licence number', async () => {
    const calls = manager(on('GET', '/users', ok([admin])));
    renderApp('/users/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Username'), 'abebe');
    await user.type(screen.getByLabelText('Full name'), 'Abebe Kebede');
    expect(screen.queryByLabelText('Professional licence number')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Professional qualification'), 'pharmacist');
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(screen.getByLabelText('Professional licence number')).toHaveAccessibleDescription('Required.');
    expect(sent(calls, 'POST', '/users')).toEqual([]);
  });

  it('changes roles and deactivates, explains the last administrator, and resets the password', async () => {
    const calls = manager(
      on('GET', '/users', ok([admin, { ...selam, roleIds: [cashier.id, retired.id] }])),
      on('PATCH', `/users/${admin.id}`, fail(409, 'LAST_ADMINISTRATOR')),
      on('PATCH', `/users/${selam.id}`, ok(selam)),
      on('POST', `/users/${selam.id}/reset-password`, ok({ user: selam, temporaryPassword: 'abeba-gize-1029' })),
    );
    const { unmount } = renderApp(`/users/${admin.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('checkbox', { name: 'Administrator' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nobody else could then manage users and roles');
    unmount();

    renderApp(`/users/${selam.id}`);
    expect(await screen.findByRole('checkbox', { name: 'Retired role' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Retired role' }));
    await user.click(screen.getByRole('checkbox', { name: 'Pharmacist' }));
    await user.click(screen.getByRole('checkbox', { name: /^Active/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved. The change applies from the user’s next action.')).toBeInTheDocument();
    expect(sent(calls, 'PATCH', `/users/${selam.id}`)).toEqual([
      {
        fullName: 'Selam Bekele',
        language: 'am',
        qualification: 'none',
        professionalLicenceNo: null,
        roleIds: [cashier.id, pharmacist.id],
        isActive: false,
      },
    ]);

    await user.click(screen.getByRole('button', { name: 'Reset password…' }));
    expect(sent(calls, 'POST', `/users/${selam.id}/reset-password`)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Reset the password' }));
    expect(await screen.findByLabelText('One-time password')).toHaveTextContent('abeba-gize-1029');
  });

  it('resets another user’s two-step sign-in after asking, never one’s own (#170)', async () => {
    const calls = manager(
      on('GET', '/users', ok([admin, selam])),
      on('POST', `/users/${selam.id}/two-step/reset`, ok(selam)),
    );
    const { unmount } = renderApp(`/users/${admin.id}`);
    await screen.findByRole('checkbox', { name: 'Administrator' });
    expect(screen.queryByRole('button', { name: 'Reset two-step sign-in…' })).not.toBeInTheDocument();
    unmount();

    renderApp(`/users/${selam.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Reset two-step sign-in…' }));
    expect(sent(calls, 'POST', `/users/${selam.id}/two-step/reset`)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Reset two-step sign-in' }));
    expect(await screen.findByText(/Two-step sign-in is reset\. Selam Bekele sets it up again/)).toBeInTheDocument();
    expect(sent(calls, 'POST', `/users/${selam.id}/two-step/reset`)).toEqual([{}]);
  });

  it('is closed to those who do not manage users', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({ permissions: ['audit.view'] }))));
    renderApp('/users/new');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });
});
