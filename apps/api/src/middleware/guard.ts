import type { RequestHandler } from 'express';
import type { SessionRules } from './session.js';

/** The session guard, built once by the app with its limits and handed to each module's routes. */
export type Guard = (rules?: SessionRules) => RequestHandler;
