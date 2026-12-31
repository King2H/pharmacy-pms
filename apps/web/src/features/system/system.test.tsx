import userEvent from '@testing-library/user-event';
import { screen, within } from '@testing-library/react';
import { SYSTEM_PROBLEMS, type SystemProblem, type SystemStatusResponse } from '@pms/shared';
import { en } from '../../i18n/en.js';
import { am } from '../../i18n/am.js';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const problem = (overrides: Partial<SystemProblem>): SystemProblem => ({
  code: 'offsite_not_set_up',
  level: 'info',
  banner: false,
  since: null,
  subject: null,
  ...overrides,
});

const status = (problems: SystemProblem[]): SystemStatusResponse => ({
  checkedAt: '2026-12-23T09:00:00.000Z',
  level: problems[0]?.level ?? 'ok',
  problems,
  backups: {
    lastSucceededAt: '2026-12-22T06:00:00.000Z',
    lastFailedAt: null,
    lastRestoreTestAt: '2026-12-20T19:30:00.000Z',
    recent: [
      {
        kind: 'scheduled',
        startedAt: '2026-12-22T06:00:00.000Z',
        status: 'succeeded',
        fileName: 'pms-20261222T060000Z-scheduled.dump.gpg',
        sizeBytes: 1024 ** 3,
        verification: 'readable',
        error: null,
      },
    ],
  },
  archiving: {
    enabled: true,
    failing: false,
    lastArchivedWal: '000000010000000000000042',
    lastArchivedAt: '2026-12-23T08:57:00.000Z',
    lastFailedWal: null,
    lastFailedAt: null,
  },
  baseBackups: {
    lastSucceededAt: '2026-12-20T19:35:00.000Z',
    timeline: 1,
    recent: [
      {
        startedAt: '2026-12-20T19:35:00.000Z',
        status: 'succeeded',
        fileName: 'pms-20261220T193500Z-base-7724443467967828011-000000010000000000000030.tar.gpg',
        sizeBytes: 2 * 1024 ** 3,
        error: null,
      },
      {
        startedAt: '2026-12-20T19:30:00.000Z',
        status: 'failed',
        fileName: null,
        sizeBytes: null,
        error: 'WAL archiving is failing',
      },
    ],
  },
  service: {
    checkedAt: '2026-12-23T08:59:00.000Z',
    backupDisk: { freeBytes: 400 * 1024 ** 3, totalBytes: 500 * 1024 ** 3 },
    databaseDisk: null,
  },
  jobs: [
    {
      name: 'expiry-quarantine',
      lastStartedAt: '2026-12-23T08:00:00.000Z',
      lastSucceededAt: '2026-12-22T08:00:00.000Z',
      lastFailedAt: '2026-12-23T08:00:00.000Z',
      lastError: 'connection refused',
    },
  ],
});

const stale = problem({ code: 'backup_stale', level: 'critical', banner: true, since: '2026-12-22T06:00:00.000Z' });

describe('system status (#155)', () => {
  it('has a sentence for every problem, in both languages', () => {
    const missing = (texts: Record<string, string>) => SYSTEM_PROBLEMS.filter((code) => !texts[code]);
    expect(missing(en.system.problems)).toEqual([]);
    expect(missing(am.system.problems)).toEqual([]);
  });

  it('shows a banner on every page when the last backup is more than 26 hours old', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['backups.manage', 'users.manage'] }))),
      on('GET', '/system/status', ok(status([stale, problem({})]))),
      on('GET', '/users', ok([])),
    );
    renderApp('/users');
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(/No successful backup for more than 26 hours/);
    expect(banner).not.toHaveTextContent(/off-site/);
    expect(within(banner).getByRole('link', { name: en.system.openStatus })).toHaveAttribute('href', '/system-status');
  });

  it('shows no banner when nothing needs action', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['backups.manage', 'users.manage'] }))),
      on('GET', '/system/status', ok(status([problem({})]))),
      on('GET', '/users', ok([])),
    );
    renderApp('/users');
    await screen.findByRole('heading', { name: en.admin.usersTitle });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('link', { name: en.system.openStatus })).toBeNull();
  });

  it('never asks for the status, or shows a banner, to someone who does not look after backups', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['users.manage'] }))),
      on('GET', '/users', ok([])),
    );
    renderApp('/users');
    await screen.findByRole('heading', { name: en.admin.usersTitle });
    expect(calls.filter((call) => call.path.startsWith('/system/status'))).toEqual([]);
  });

  it('lists backups, the service, the disks and the daily jobs, naming a failing job and its error', async () => {
    const failing = problem({
      code: 'job_failed',
      level: 'warning',
      banner: true,
      since: '2026-12-23T08:00:00.000Z',
      subject: 'expiry-quarantine',
    });
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['backups.manage'] }))),
      on('GET', '/system/status', ok(status([failing, problem({})]))),
    );
    renderApp('/system-status');
    await screen.findByRole('heading', { name: en.system.title, level: 1 });
    expect(await screen.findByText(en.system.level.warning, { exact: false })).toBeInTheDocument();
    expect(screen.getAllByText(/The daily job “Expiry quarantine” failed/).length).toBeGreaterThan(0);
    expect(screen.getByText('connection refused')).toBeInTheDocument();
    expect(screen.getByText('400.0 GB free of 500.0 GB (80 %)')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: /Succeeded \(read back\)/ })).toBeInTheDocument();
    expect(screen.getByText(en.system.offsiteNotSetUp)).toBeInTheDocument();
  });

  it('shows the most serious problem on one line, the others one click away, and none of it in print (#195)', async () => {
    const failing = problem({ code: 'job_failed', level: 'warning', banner: true, subject: 'expiry-quarantine' });
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['backups.manage', 'users.manage'] }))),
      on('GET', '/system/status', ok(status([failing, stale]))),
      on('GET', '/users', ok([])),
    );
    renderApp('/users');
    const user = userEvent.setup();
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(/No successful backup for more than 26 hours/);
    expect(banner).not.toHaveTextContent(/Expiry quarantine/);
    expect(banner.parentElement).toHaveClass('print:hidden');

    const more = within(banner).getByRole('button', { name: 'Show all (2)' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(
      within(banner)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      expect.stringMatching(/No successful backup for more than 26 hours/),
      expect.stringMatching(/The daily job “Expiry quarantine” failed/),
    ]);
    await user.click(within(banner).getByRole('button', { name: 'Show fewer' }));
    expect(banner).not.toHaveTextContent(/Expiry quarantine/);
    expect(within(banner).getByRole('link', { name: en.system.openStatus })).toHaveAttribute('href', '/system-status');
  });

  it('raises the banner when WAL archiving fails (#188)', async () => {
    const archiving = problem({
      code: 'wal_archiving_failed',
      level: 'critical',
      banner: true,
      since: '2026-12-23T08:40:00.000Z',
    });
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['backups.manage', 'users.manage'] }))),
      on('GET', '/system/status', ok(status([archiving, problem({})]))),
      on('GET', '/users', ok([])),
    );
    renderApp('/users');
    expect(await screen.findByRole('alert')).toHaveTextContent(/WAL archiving has been failing since/);
  });

  it('shows WAL archiving, the timeline and the base backups (#188)', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['backups.manage'] }))),
      on('GET', '/system/status', ok(status([problem({})]))),
    );
    renderApp('/system-status');
    const heading = await screen.findByRole('heading', { name: en.system.archivingTitle, level: 2 });
    const details = heading.nextElementSibling as HTMLElement;
    expect(within(details).getByText(en.system.archivingState.on)).toBeInTheDocument();
    expect(within(details).getByText(/^000000010000000000000042, .* \(3 min ago\)$/)).toBeInTheDocument();
    expect(within(details).queryByText(en.system.lastArchiveFailure)).toBeNull();
    const base = screen.getByRole('table', { name: en.system.recentBaseBackups });
    expect(within(base).getAllByRole('row')).toHaveLength(3);
    expect(within(base).getByText('WAL archiving is failing')).toBeInTheDocument();
    expect(within(base).getByText('2048 MB')).toBeInTheDocument();
  });
});
