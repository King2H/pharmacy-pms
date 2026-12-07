import { sql } from 'kysely';
import type { Queryable } from './tx.js';

/** The group role the API works as (migration 0001_baseline). */
export const APP_ROLE = 'pms_app';

interface RoleFacts {
  user: string;
  is_superuser: boolean;
  can_create_roles: boolean;
  can_create_databases: boolean;
  owns_database: boolean;
  can_create_in_public: boolean;
  is_app_member: boolean;
}

/**
 * Refuses to run the API as the database owner or a superuser (ADR-0002): the API's user must be a
 * member of `pms_app` and unable to change the schema, so a bug or an injection cannot alter tables,
 * and append-only rules enforced by privileges hold.
 */
export async function assertLeastPrivilege(db: Queryable): Promise<void> {
  const { rows } = await sql<RoleFacts>`
    SELECT current_user AS user,
           r.rolsuper AS is_superuser,
           r.rolcreaterole AS can_create_roles,
           r.rolcreatedb AS can_create_databases,
           d.datdba = r.oid AS owns_database,
           has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_public,
           pg_has_role(current_user, ${APP_ROLE}, 'MEMBER') AS is_app_member
      FROM pg_roles r, pg_database d
     WHERE r.rolname = current_user AND d.datname = current_database()`.execute(db);
  const facts = rows[0];
  if (!facts) throw new Error('Could not read the database role of the API connection');

  const problems = [
    facts.is_superuser && 'is a superuser',
    facts.can_create_roles && 'can create roles',
    facts.can_create_databases && 'can create databases',
    facts.owns_database && 'owns the database',
    facts.can_create_in_public && 'can create tables',
    !facts.is_app_member && `is not a member of ${APP_ROLE}`,
  ].filter((p): p is string => typeof p === 'string');

  if (problems.length > 0) {
    throw new Error(
      `The API must connect as its own least-privilege user, but "${facts.user}" ${problems.join(', ')}. ` +
        'Set DATABASE_URL to the user created by `npm run db:app-role` (docs/development.md).',
    );
  }
}
