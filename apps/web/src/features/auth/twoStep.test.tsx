import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { am } from '../../i18n/am.js';
import { fail, fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const CODES = 'ABCDEFGHIJ'.split('').map((letter) => `${letter}AAA-BBBB-CCCC-DD23`);
const SETUP = { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: 'otpauth://totp/PMS:abebe?secret=JBSWY3DPEHPK3PXP' };
const OPEN = session({
  permissions: ['audit.view'],
  twoStep: { enabled: true, required: true, recoveryCodesLeft: 10 },
});

describe('Two-step sign-in (#170)', () => {
  it('asks for the code after the password; nothing else opens until it is right', async () => {
    let current = session({ secondFactor: 'code', twoStep: { enabled: true, required: true, recoveryCodesLeft: 10 } });
    const calls = fakeApi(
      on('GET', '/auth/session', () => ok(current)),
      on('POST', '/auth/two-step/verify', (call) => {
        if ((call.body as { code?: string }).code !== '123456') return fail(401, 'INVALID_TWO_STEP_CODE');
        current = OPEN;
        return ok(current);
      }),
      on('GET', '/audit-events', ok({ events: [], nextBefore: null })),
      on('GET', '/users', ok([])),
    );
    renderApp('/audit');
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Two-step sign-in' });
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Code from the app'), '12345');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Type the 6 digits the app shows.')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/auth/two-step/verify')).toBe(false);

    await user.clear(screen.getByLabelText('Code from the app'));
    await user.type(screen.getByLabelText('Code from the app'), '000000');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is wrong, expired or already used.');

    await user.clear(screen.getByLabelText('Code from the app'));
    await user.type(screen.getByLabelText('Code from the app'), '123456');
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Audit log' });
  });

  it('switches to the other language at the second step and keeps it (#173)', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({ secondFactor: 'code' }))));
    renderApp('/');
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Two-step sign-in' });
    await user.click(screen.getByRole('button', { name: 'አማርኛ' }));
    expect(await screen.findByRole('heading', { name: am.twoStep.title })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole('heading', { name: am.twoStep.title })).toBeInTheDocument();
  });

  it('takes a recovery code instead', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ secondFactor: 'code' }))),
      on('POST', '/auth/two-step/verify', ok(OPEN)),
      on('GET', '/audit-events', ok({ events: [], nextBefore: null })),
      on('GET', '/users', ok([])),
    );
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Use a recovery code instead' }));
    await user.type(screen.getByLabelText('Recovery code'), 'abcd-efgh-ijkl-mn23');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/auth/two-step/verify')?.body).toEqual({
        recoveryCode: 'abcd-efgh-ijkl-mn23',
      }),
    );
  });

  it('sets it up at the first sign-in: QR code, first code, then the recovery codes before the app opens', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ secondFactor: 'setup', twoStep: { required: true } }))),
      on('POST', '/auth/two-step/setup', ok(SETUP)),
      on('POST', '/auth/two-step/confirm', ok({ recoveryCodes: CODES, session: OPEN })),
    );
    renderApp('/');
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Set up two-step sign-in' });
    expect(await screen.findByRole('img', { name: 'QR code to scan with the authenticator app' })).toBeInTheDocument();
    expect(screen.getByLabelText('Key')).toHaveTextContent('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
    expect(calls.find((c) => c.path === '/auth/two-step/setup')?.body).toEqual({});

    await user.type(screen.getByLabelText('The 6-digit code the app now shows'), '654321');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    const list = await screen.findByRole('list', { name: 'Recovery codes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'I have kept the codes' }));
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/auth/two-step/confirm')?.body).toEqual({ code: '654321' });
  });
});

describe('My account: two-step sign-in', () => {
  it('shows the state; a user who must use it cannot turn it off', async () => {
    fakeApi(on('GET', '/auth/session', ok(OPEN)));
    renderApp('/account');
    expect(await screen.findByText('On. 10 recovery codes left.')).toBeInTheDocument();
    expect(screen.getByText('Your roles need two-step sign-in: it cannot be turned off.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use a new phone' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn off two-step sign-in' })).not.toBeInTheDocument();
  });

  it('renews the recovery codes with the password', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(OPEN)),
      on('POST', '/auth/two-step/recovery-codes', ok({ recoveryCodes: CODES })),
    );
    renderApp('/account');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New recovery codes' }));
    await user.type(screen.getByLabelText('Password'), 'my password 12');
    await user.click(screen.getByRole('button', { name: 'New recovery codes' }));
    expect(await screen.findByRole('list', { name: 'Recovery codes' })).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/auth/two-step/recovery-codes')?.body).toEqual({ password: 'my password 12' });
  });

  it('prints only the recovery codes while they are shown, in every supported browser (no :has())', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(OPEN)),
      on('POST', '/auth/two-step/recovery-codes', ok({ recoveryCodes: CODES })),
    );
    renderApp('/account');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New recovery codes' }));
    await user.type(screen.getByLabelText('Password'), 'my password 12');
    expect(document.body).not.toHaveAttribute('data-print-alone');
    await user.click(screen.getByRole('button', { name: 'New recovery codes' }));
    const codes = await screen.findByRole('list', { name: 'Recovery codes' });
    expect(document.body).toHaveAttribute('data-print-alone');
    expect(codes.closest('[data-print-alone-target]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'I have kept the codes' }));
    expect(document.body).not.toHaveAttribute('data-print-alone');
  });

  it('lets someone who chose it turn it off with the password and a code', async () => {
    let current = session({ twoStep: { enabled: true, recoveryCodesLeft: 3 } });
    const calls = fakeApi(
      on('GET', '/auth/session', () => ok(current)),
      on('POST', '/auth/two-step/off', () => {
        current = session({});
        return ok(current);
      }),
    );
    renderApp('/account');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Turn off two-step sign-in' }));
    await user.type(screen.getByLabelText('Password'), 'my password 12');
    await user.type(screen.getByLabelText('Code from the app'), '111222');
    await user.click(screen.getAllByRole('button', { name: 'Turn off two-step sign-in' }).at(-1)!);
    expect(await screen.findByText('Off.')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/auth/two-step/off')?.body).toEqual({
      password: 'my password 12',
      code: '111222',
    });
  });

  it('after a PIN switch, says to sign in with the password instead', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({ signIn: 'pin', twoStep: { enabled: true } }))));
    renderApp('/account');
    expect(
      await screen.findByText('You switched in with your PIN. To change two-step sign-in, sign in with your password.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use a new phone' })).not.toBeInTheDocument();
  });
});
