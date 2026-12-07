import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { organizationController } from './organization.controller.js';

/**
 * Setup itself runs from the command line (`npm run setup`) until sign-in exists (#18): an open setup
 * endpoint would let anyone on the network claim a fresh installation.
 */
export function organizationRoutes(db: Queryable): Router {
  const controller = organizationController(db);
  return Router().get('/setup/status', controller.setupStatus);
}
