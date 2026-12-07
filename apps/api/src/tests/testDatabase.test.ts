import { describe, expect, it } from 'vitest';
import { resolveTestDatabaseUrls } from './testDatabase.js';

const env = {
  DATABASE_URL: 'postgres://pms_api:secret@localhost:5433/pms',
  MIGRATION_DATABASE_URL: 'postgres://pms:owner@localhost:5433/pms',
};

describe('resolveTestDatabaseUrls', () => {
  it('uses the development database name plus _test, for both users', () => {
    expect(resolveTestDatabaseUrls(env)).toEqual({
      appUrl: 'postgres://pms_api:secret@localhost:5433/pms_test',
      ownerUrl: 'postgres://pms:owner@localhost:5433/pms_test',
    });
  });

  it('takes the database from TEST_DATABASE_URL when set', () => {
    const urls = resolveTestDatabaseUrls({
      ...env,
      TEST_DATABASE_URL: 'postgres://pms_api:secret@localhost:5433/ci_test',
    });
    expect(urls.ownerUrl).toBe('postgres://pms:owner@localhost:5433/ci_test');
  });

  it('refuses a test database whose name does not end in _test', () => {
    expect(() =>
      resolveTestDatabaseUrls({ ...env, TEST_DATABASE_URL: 'postgres://pms_api:secret@localhost:5433/pms' }),
    ).toThrow('must end in "_test"');
  });

  it('explains what is missing when the database settings are absent', () => {
    expect(() => resolveTestDatabaseUrls({})).toThrow('DATABASE_URL and MIGRATION_DATABASE_URL');
  });
});
