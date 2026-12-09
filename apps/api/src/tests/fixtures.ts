import { sql } from 'kysely';
import { SetupRequestSchema, type SetupRequest } from '@pms/shared';
import { createDatabase, type Database } from '../db/database.js';
import { resolveTestDatabaseUrls } from './testDatabase.js';

/** The test database twice: as the API's user (what the code under test uses) and as the owner (fixtures). */
export function openTestDatabases(options: { max?: number } = {}): { app: Database; owner: Database } {
  const urls = resolveTestDatabaseUrls(process.env);
  return { app: createDatabase(urls.appUrl, options), owner: createDatabase(urls.ownerUrl, { max: 1 }) };
}

/**
 * Empties every business table, as the owner: the API's user may not delete organizations, branches or
 * number series, by design. Add each new business table here.
 */
export async function resetBusinessData(owner: Database): Promise<void> {
  await sql`TRUNCATE organization, branch, location, setting, document_sequence, app_user, user_branch, session`.execute(
    owner.db,
  );
}

export function setupRequest(overrides: { branchCode?: string } = {}): SetupRequest {
  return SetupRequestSchema.parse({
    organization: { nameEn: 'Test Pharmacy', nameAm: 'ሙከራ ፋርማሲ', licenceType: 'pharmacy' },
    branch: { code: overrides.branchCode ?? 'B01', nameEn: 'Main branch', nameAm: 'ዋና ቅርንጫፍ' },
  });
}

/** Postgres error code of a failed statement ('23505' unique violation, '42501' permission denied, …). */
export async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code;
  }
  throw new Error('Expected the statement to fail');
}
