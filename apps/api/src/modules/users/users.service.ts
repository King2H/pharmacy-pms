import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { generateTemporaryPassword, hashSecret } from '../../lib/password.js';
import { getSetupStatus } from '../organization/organization.service.js';
import { anyUserExists, grantAllActiveBranches, insertUser } from './users.repository.js';

export interface FirstAdministrator {
  userId: string;
  username: string;
  /** Shown once to whoever runs the command; only its hash is stored. Must be changed at first sign-in. */
  temporaryPassword: string;
  branchCodes: string[];
}

/**
 * Use case: the installation's first user, created from the command line during setup (#18). There is no
 * default password: a one-time password is generated and must be changed at the first sign-in. Refused once
 * any user exists; later users are created by an administrator. The Administrator role arrives with #19.
 */
export async function createFirstAdministrator(
  db: Queryable,
  input: { username: string; fullName: string },
): Promise<FirstAdministrator> {
  if (!(await getSetupStatus(db)).configured) {
    throw new NotFoundError('Set up the installation first (npm run setup)');
  }
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashSecret(temporaryPassword);
  // Serializable: two runs at once cannot both see "no users yet".
  return withTransaction(
    db,
    async (tx) => {
      if (await anyUserExists(tx)) throw new AppError('ALREADY_SET_UP', 'The first administrator already exists');
      const userId = await insertUser(tx, {
        username: input.username,
        fullName: input.fullName,
        passwordHash,
        mustChangePassword: true,
        createdBy: null,
      });
      const branchCodes = await grantAllActiveBranches(tx, userId);
      return { userId, username: input.username, temporaryPassword, branchCodes };
    },
    { isolationLevel: 'serializable' },
  );
}
