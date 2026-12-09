import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReferenceEntry } from '@pms/shared';
import { fail, fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const tablet: ReferenceEntry = {
  id: '00000000-0000-4000-8000-0000000000f1',
  code: 'tablet',
  nameEn: 'Tablet',
  nameAm: 'ኪኒን',
  isActive: true,
};

const signedIn = on('GET', '/auth/session', ok(session({ permissions: ['catalog.manage'] })));

describe('Reference lists', () => {
  it('opens the first list from the sidebar and shows each list on its own tab', async () => {
    fakeApi(
      signedIn,
      on('GET', '/reference/dosage-forms', ok([tablet])),
      on(
        'GET',
        '/reference/countries',
        ok([{ ...tablet, id: tablet.id.replace('f1', 'f2'), code: 'ET', nameEn: 'Ethiopia', nameAm: 'ኢትዮጵያ' }]),
      ),
    );
    const { router } = renderApp('/');
    const user = userEvent.setup();
    await user.click(
      within(await screen.findByRole('navigation', { name: 'Main menu' })).getByRole('link', {
        name: 'Reference lists',
      }),
    );
    expect(await screen.findByRole('cell', { name: 'Tablet' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/reference/dosage-forms');

    await user.click(
      within(screen.getByRole('navigation', { name: 'Lists' })).getByRole('link', { name: 'Countries' }),
    );
    expect(await screen.findByRole('cell', { name: 'Ethiopia' })).toBeInTheDocument();
    expect(screen.getByLabelText('Code')).toHaveAccessibleDescription(/two-letter ISO code/);
  });

  it('adds an entry, checking the code rule of the list before sending', async () => {
    const calls = fakeApi(
      signedIn,
      on('GET', '/reference/countries', ok([])),
      on('POST', '/reference/countries', (call) => ({ status: 201, body: { ...tablet, ...(call.body as object) } })),
    );
    renderApp('/reference/countries');
    const user = userEvent.setup();
    expect(await screen.findByText('This list is empty.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Code'), 'kenya');
    await user.type(screen.getByLabelText('Name in English'), 'Kenya');
    await user.type(screen.getByLabelText('Name in Amharic'), 'ኬንያ');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByLabelText('Code')).toHaveAccessibleDescription(/two-letter ISO code/);
    expect(screen.getByLabelText('Code')).toBeInvalid();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.clear(screen.getByLabelText('Code'));
    await user.type(screen.getByLabelText('Code'), 'KE');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ code: 'KE', nameEn: 'Kenya', nameAm: 'ኬንያ' }),
    );
    await vi.waitFor(() => expect(screen.getByLabelText('Code')).toHaveValue(''));
  });

  it('shows a code already in the list under the code field', async () => {
    fakeApi(
      signedIn,
      on('GET', '/reference/dosage-forms', ok([tablet])),
      on('POST', '/reference/dosage-forms', fail(409, 'ALREADY_EXISTS', { field: 'code' })),
    );
    renderApp('/reference/dosage-forms');
    const user = userEvent.setup();
    await screen.findByRole('cell', { name: 'Tablet' });
    await user.type(screen.getByLabelText('Code'), 'tablet');
    await user.type(screen.getByLabelText('Name in English'), 'Tablet');
    await user.type(screen.getByLabelText('Name in Amharic'), 'ኪኒን');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('This code is already used in this list.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renames and deactivates an entry; the code is not editable', async () => {
    const calls = fakeApi(
      signedIn,
      on('GET', '/reference/dosage-forms', ok([tablet])),
      on('PATCH', `/reference/dosage-forms/${tablet.id}`, (call) => ok({ ...tablet, ...(call.body as object) })),
    );
    renderApp('/reference/dosage-forms');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit Tablet' }));
    const form = screen.getByRole('form', { name: 'Edit tablet' });
    expect(within(form).queryByLabelText('Code')).not.toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Name in Amharic'));
    await user.type(within(form).getByLabelText('Name in Amharic'), 'ታብሌት');
    await user.click(within(form).getByLabelText(/Active/));
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        nameEn: 'Tablet',
        nameAm: 'ታብሌት',
        isActive: false,
      }),
    );
    expect(await screen.findByRole('form', { name: 'Add' })).toBeInTheDocument();
  });

  it('answers an unknown list with "no such page"', async () => {
    fakeApi(signedIn);
    renderApp('/reference/roles');
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no such page.');
  });

  it('is refused without catalog.manage', async () => {
    const calls = fakeApi(on('GET', '/auth/session', ok(session({ permissions: [] }))));
    renderApp('/reference/dosage-forms');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to open this page.');
    expect(calls.some((c) => c.path.startsWith('/reference'))).toBe(false);
  });
});
