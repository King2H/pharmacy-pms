import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fail, fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const noSession = on('GET', '/auth/session', fail(401, 'UNAUTHENTICATED'));

describe('Sign-in', () => {
  it('sends a visitor with no session to the sign-in page, then back where they were going', async () => {
    let signedIn = false;
    const calls = fakeApi(
      on('GET', '/auth/session', () =>
        signedIn ? ok(session({ permissions: ['audit.view'] })) : fail(401, 'UNAUTHENTICATED'),
      ),
      on('POST', '/auth/login', () => {
        signedIn = true;
        return ok(session({ permissions: ['audit.view'] }));
      }),
      on('GET', '/audit-events', ok({ events: [], nextBefore: null })),
      on('GET', '/users', ok([])),
    );
    const { router } = renderApp('/audit');

    await screen.findByRole('heading', { name: 'Sign in to the pharmacy' });
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?next=%2Faudit');

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Username'), ' Abebe ');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.keyboard('{Enter}');

    await screen.findByRole('heading', { name: 'Audit log' });
    expect(router.state.location.pathname).toBe('/audit');
    expect(calls.find((c) => c.path === '/auth/login')?.body).toEqual({
      username: 'abebe',
      password: 'correct horse battery',
    });
  });

  it('says what is wrong, in the chosen language, when the password is wrong', async () => {
    fakeApi(noSession, on('POST', '/auth/login', fail(401, 'INVALID_CREDENTIALS')));
    renderApp('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Username'), 'abebe');
    await user.type(screen.getByLabelText('Password'), 'wrong password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username, password or PIN.');
  });

  it('asks for the branch code only for a user who works in several branches', async () => {
    const calls = fakeApi(
      noSession,
      on('POST', '/auth/login', (call) =>
        (call.body as { branchCode?: string }).branchCode === 'B02'
          ? ok(session({}))
          : fail(403, 'NO_BRANCH_ACCESS', { reason: 'choose_branch' }),
      ),
    );
    renderApp('/login');
    const user = userEvent.setup();
    expect(await screen.findByLabelText('Username')).toBeInTheDocument();
    expect(screen.queryByLabelText('Branch code')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Username'), 'abebe');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.keyboard('{Enter}');
    await user.type(await screen.findByLabelText('Branch code'), 'b02');
    await user.keyboard('{Enter}');

    await screen.findByRole('heading', { name: 'Home' });
    expect(
      calls.filter((c) => c.path === '/auth/login').map((c) => (c.body as { branchCode?: string }).branchCode),
    ).toEqual([undefined, 'B02']);
  });

  it('does not send the form while a field is empty', async () => {
    const calls = fakeApi(noSession);
    renderApp('/login');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findAllByText('Required.')).toHaveLength(2);
    expect(calls.some((c) => c.path === '/auth/login')).toBe(false);
  });

  it('sends the CSRF token of the session with every change, and signs out to the sign-in page', async () => {
    let signedIn = true;
    const calls = fakeApi(
      on('GET', '/auth/session', () => (signedIn ? ok(session({})) : fail(401, 'UNAUTHENTICATED'))),
      on('POST', '/auth/logout', () => {
        signedIn = false;
        return { status: 204 };
      }),
    );
    const { router } = renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(calls.find((c) => c.path === '/auth/logout')?.headers['X-CSRF-Token']).toBe('csrf-token');
  });

  it("does not hand the next user the previous user's page after a sign-out", async () => {
    let signedIn = true;
    fakeApi(
      on('GET', '/auth/session', () =>
        signedIn ? ok(session({ permissions: ['audit.view'] })) : fail(401, 'UNAUTHENTICATED'),
      ),
      on('GET', '/audit-events', ok({ events: [], nextBefore: null })),
      on('GET', '/users', ok([])),
      on('POST', '/auth/logout', () => {
        signedIn = false;
        return { status: 204 };
      }),
    );
    const { router } = renderApp('/audit');
    await screen.findByRole('heading', { name: 'Audit log' });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('heading', { name: 'Sign in to the pharmacy' });
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('');
  });

  it('never sends the user to another site after sign-in', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({}))));
    const { router } = renderApp('/login?next=//evil.example');
    await screen.findByRole('heading', { name: 'Home' });
    expect(router.state.location.pathname).toBe('/');
  });
});

describe('Locked and new-password sessions', () => {
  it('shows the lock screen to an idle session, and unlocks it with a PIN', async () => {
    let locked = true;
    const calls = fakeApi(
      on('GET', '/auth/session', () => ok(session({ locked }))),
      on('POST', '/auth/switch', (call) => {
        if ((call.body as { pin: string }).pin !== '4321') return fail(401, 'INVALID_CREDENTIALS');
        locked = false;
        return ok(session({}));
      }),
    );
    renderApp('/');
    await screen.findByRole('heading', { name: 'Terminal locked' });
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toHaveValue('abebe');

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('PIN'), '1111');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username, password or PIN.');
    expect(screen.getByLabelText('PIN')).toHaveValue('');

    await user.type(screen.getByLabelText('PIN'), '4321');
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Home' });
    expect(calls.filter((c) => c.path === '/auth/switch')).toHaveLength(2);
  });

  it('locks the screen as soon as any request answers that the session locked', async () => {
    let locked = false;
    fakeApi(
      on('GET', '/auth/session', () => ok(session({ locked, permissions: ['users.manage'] }))),
      on('GET', '/users', () => {
        locked = true;
        return fail(423, 'SESSION_LOCKED');
      }),
      on('GET', '/roles', ok([])),
    );
    renderApp('/users');
    await screen.findByRole('heading', { name: 'Terminal locked' });
  });

  it('shows only the password change to a user with a password set by someone else', async () => {
    let mustChange = true;
    const calls = fakeApi(
      on('GET', '/auth/session', () => ok(session({ user: { mustChangePassword: mustChange } }))),
      on('POST', '/auth/password', () => {
        mustChange = false;
        return ok(session({}));
      }),
    );
    renderApp('/');
    await screen.findByRole('heading', { name: 'Choose a new password' });
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Current password'), 'one-time-pass');
    await user.type(screen.getByLabelText('New password'), 'short');
    await user.keyboard('{Enter}');
    // The rule is also the field's hint: the field is marked invalid, and the error is read out with it.
    await waitFor(() => expect(screen.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByLabelText('New password')).toHaveAccessibleDescription(
      /At least 12 characters\..*At least 12 characters\./,
    );
    expect(calls.some((c) => c.path === '/auth/password')).toBe(false);

    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'a much longer password');
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Home' });
  });

  it('says under the field when the new password is the same as the current one, without asking the server', async () => {
    const calls = fakeApi(on('GET', '/auth/session', ok(session({ user: { mustChangePassword: true } }))));
    renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Current password'), 'the same password');
    await user.type(screen.getByLabelText('New password'), 'the same password');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Choose a password different from the current one.')).toBeInTheDocument();
    expect(screen.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.path === '/auth/password')).toBe(false);
  });

  it("shows the server's objection to the new password under that field", async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ user: { mustChangePassword: true } }))),
      on(
        'POST',
        '/auth/password',
        fail(400, 'VALIDATION_FAILED', {
          issues: [{ path: ['body', 'newPassword'], message: 'Choose a password different', code: 'custom' }],
        }),
      ),
    );
    renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Current password'), 'one-time-pass');
    await user.type(screen.getByLabelText('New password'), 'a much longer password');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Choose a password different from the current one.')).toBeInTheDocument();
    expect(screen.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Check the highlighted fields.')).not.toBeInTheDocument();
  });

  it('marks the current password as wrong when the server says so', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ user: { mustChangePassword: true } }))),
      on(
        'POST',
        '/auth/password',
        fail(400, 'VALIDATION_FAILED', {
          issues: [{ path: ['body', 'currentPassword'], message: 'Wrong password', code: 'custom' }],
        }),
      ),
    );
    renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Current password'), 'not it');
    await user.type(screen.getByLabelText('New password'), 'a much longer password');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('The password is wrong.')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true');
  });
});
