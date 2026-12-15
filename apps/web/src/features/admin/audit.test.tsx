import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AUDIT_ACTION_CODES, type AuditEvent } from '@pms/shared';
import { en } from '../../i18n/en.js';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';
import { areaOf } from './AuditPage.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const event = (seq: number, overrides: Partial<AuditEvent>): AuditEvent => ({
  seq: String(seq),
  occurredAt: '2026-12-10T06:19:00.000Z',
  userId: uuid(1),
  userName: 'Negassi Hafte',
  branchId: uuid(2),
  action: 'auth.login',
  entityType: 'user',
  entityId: uuid(1),
  data: {},
  ip: '127.0.0.1',
  prevHash: '0'.repeat(64),
  hash: '1'.repeat(64),
  ...overrides,
});
const query = (calls: Call[]) =>
  calls
    .filter((call) => call.path.startsWith('/audit-events'))
    .map((call) => new URLSearchParams(call.path.split('?')[1]));

describe('audit log', () => {
  it('names every action in plain words, in an area', () => {
    const labels = en.audit.actions as Record<string, string>;
    expect(AUDIT_ACTION_CODES.filter((action) => !labels[action])).toEqual([]);
    expect(AUDIT_ACTION_CODES.filter((action) => areaOf(action) === 'other')).toEqual([]);
  });

  it('reads like a record: who by name, what in words, a link to the document, details as pairs', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['audit.view', 'reports.stock'] }))),
      on(
        'GET',
        '/audit-events',
        ok({
          events: [
            event(3, {
              action: 'stock_count.posted',
              entityType: 'stock_count',
              entityId: uuid(90),
              data: { number: 'B01-CNT-2026-000001', lines: 2, variances: 1, baseUnitsOut: 2, valueOut: '5.00' },
            }),
            event(2, { action: 'supplier.created', entityType: 'supplier', entityId: uuid(91) }),
            event(1, { userId: null, userName: null, action: 'auth.login_failed', data: { username: 'ghost' } }),
          ],
          nextBefore: null,
        }),
      ),
    );
    renderApp('/audit');
    const user = userEvent.setup();
    const count = await screen.findByRole('row', { name: /Stock count posted/ });
    expect(count).toHaveTextContent('Negassi Hafte');
    expect(within(count).getByRole('link', { name: 'Stock count B01-CNT-2026-000001' })).toHaveAttribute(
      'href',
      `/stock-counts/${uuid(90)}`,
    );
    expect(count).toHaveTextContent('lines2');
    expect(count).not.toHaveTextContent('value out');
    await user.click(within(count).getByRole('button', { name: '1 more' }));
    expect(count).toHaveTextContent('value out5.00');
    // A record this user may not open is named, not linked.
    const supplier = screen.getByRole('row', { name: /Supplier created/ });
    expect(supplier).toHaveTextContent('Supplier');
    expect(within(supplier).queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Sign-in refused/ })).toHaveTextContent('System');
    // Without users.manage there is no list of users to filter by.
    expect(screen.queryByLabelText('User')).not.toBeInTheDocument();
  });

  it('filters by action and user', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['audit.view', 'users.manage'] }))),
      on('GET', '/users', ok([{ id: uuid(1), username: 'negassi', fullName: 'Negassi Hafte' }])),
      on('GET', '/audit-events', ok({ events: [event(1, {})], nextBefore: null })),
    );
    renderApp('/audit');
    const user = userEvent.setup();
    await screen.findByRole('row', { name: /Signed in/ });
    await user.selectOptions(screen.getByLabelText('Action'), 'stock_count.posted');
    await pick(user, 'User', 'neg', 'Negassi Hafte (negassi)');
    // The users are searched by what was typed, a page at a time, never listed whole.
    expect(calls.some((call) => call.path.startsWith('/users?search=neg&limit='))).toBe(true);
    expect(screen.getByRole('combobox', { name: 'User' })).toHaveValue('Negassi Hafte (negassi)');
    const last = query(calls).at(-1);
    expect(last?.get('action')).toBe('stock_count.posted');
    expect(last?.get('userId')).toBe(uuid(1));
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(query(calls).at(-1)?.get('action')).toBeNull();
    expect(query(calls).at(-1)?.get('userId')).toBeNull();
    expect(screen.getByRole('combobox', { name: 'User' })).toHaveValue('');
  });

  it('filters by patient number, typed, for a patient asking who saw their record (#117)', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['audit.view'] }))),
      on(
        'GET',
        '/audit-events',
        ok({
          events: [event(2, { action: 'patient.viewed', entityType: 'patient', entityId: uuid(9) })],
          nextBefore: null,
        }),
      ),
    );
    renderApp('/audit');
    const user = userEvent.setup();
    expect(await screen.findByRole('row', { name: /Patient record opened/ })).toBeInTheDocument();
    const field = screen.getByLabelText('Patient number');
    expect(field).toHaveAccessibleDescription('Who read or changed this patient’s record and prescriptions');
    await user.type(field, 'p0000');
    // Not a whole number yet: nothing asked.
    expect(query(calls).every((q) => q.get('patient') === null)).toBe(true);
    await user.type(field, '07');
    expect(query(calls).at(-1)?.get('patient')).toBe('P000007');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(field).toHaveValue('');
    expect(query(calls).at(-1)?.get('patient')).toBeNull();
  });
});
