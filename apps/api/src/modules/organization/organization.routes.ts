import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { Guard } from '../../middleware/guard.js';
import { organizationController } from './organization.controller.js';

/**
 * Setup itself runs from the command line (`npm run setup`) until sign-in exists (#18): an open setup
 * endpoint would let anyone on the network claim a fresh installation. The signed-in branch's stock locations are
 * open to every signed-in user: documents that move stock name them.
 */
export function organizationRoutes(db: Queryable, guard: Guard): Router {
  const controller = organizationController(db);
  return Router().get('/setup/status', controller.setupStatus).get('/locations', guard(), controller.locations);
}
