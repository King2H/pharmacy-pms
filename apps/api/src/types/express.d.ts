import 'express';
import type { SessionContext } from '../modules/auth/auth.service.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by the requestId middleware; in every log line and error response for this request. */
      requestId: string;
      /** The request parts parsed by validate(); read them with valid(req, schemas). */
      valid?: Partial<Record<'params' | 'query' | 'body', unknown>>;
      /** The signed-in session, set by the session guard; read it with signedIn(req). */
      auth?: SessionContext;
    }
  }
}
