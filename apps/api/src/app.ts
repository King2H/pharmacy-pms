import { randomBytes } from 'node:crypto';
import express, { Router, type Express } from 'express';
import { API_BASE_PATH, type HealthResponse } from '@pms/shared';
import { BODY_LIMIT, IMPORTS_PATH } from './lib/limits.js';
import type { Logger } from 'pino';
import type { Queryable } from './db/tx.js';
import { AttemptLimiter } from './lib/attemptLimiter.js';
import { silentLogger } from './lib/log.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { requestLog } from './middleware/requestLog.js';
import { noStore, securityHeaders } from './middleware/securityHeaders.js';
import { sessionGuard } from './middleware/session.js';
import { webApp } from './middleware/webApp.js';
import { accessRoutes } from './modules/access/index.js';
import { alertsRoutes } from './modules/alerts/index.js';
import { auditRoutes } from './modules/audit/index.js';
import { authRoutes, CLIENT_LIMIT } from './modules/auth/index.js';
import type { AuthLimits } from './modules/auth/index.js';
import { inventoryRoutes } from './modules/inventory/index.js';
import { pricingRoutes } from './modules/pricing/index.js';
import { catalogueRoutes, referenceRoutes } from './modules/catalogue/index.js';
import { organizationRoutes } from './modules/organization/index.js';
import { settingsRoutes } from './modules/settings/index.js';
import { expensesRoutes } from './modules/expenses/index.js';
import { pnlRoutes } from './modules/pnl/index.js';
import { reportsRoutes } from './modules/reports/index.js';
import { dashboardRoutes } from './modules/dashboard/index.js';
import { taxRoutes } from './modules/tax/index.js';
import { receivablesRoutes } from './modules/receivables/index.js';
import { payablesRoutes } from './modules/payables/index.js';
import { goodsReceiptRefs, purchasingRoutes, supplierReturnRefs } from './modules/purchasing/index.js';
import { suppliersRoutes } from './modules/suppliers/index.js';
import { customersRoutes } from './modules/customers/index.js';
import { patientsRoutes } from './modules/patients/index.js';
import { prescribersRoutes } from './modules/prescribers/index.js';
import { prescriptionsRoutes } from './modules/prescriptions/index.js';
import { financeRoutes } from './modules/finance/index.js';
import { saleRefs, saleReturnRefs, saleVoidRefs, salesRoutes } from './modules/sales/index.js';
import { shiftsRoutes } from './modules/shifts/index.js';
import { systemRoutes } from './modules/system/index.js';
import { usersRoutes } from './modules/users/index.js';
import { buildOpenApiDocument } from './openapi/document.js';

export interface AuthOptions extends AuthLimits {
  cookieSecure: boolean;
  /** Failed sign-ins per computer; tests pass their own to control it. */
  limiter?: AttemptLimiter;
  /**
   * MFA_KEY, which seals the two-step secrets (#170). The server always passes the configured one; without it (tests)
   * a key is made for this process, so secrets set up in it do not survive a restart.
   */
  twoStepKey?: Buffer;
}

export const DEFAULT_AUTH: AuthOptions = { idleTimeoutMinutes: 480, absoluteTimeoutHours: 12, cookieSecure: true };

export interface AppDependencies {
  db: Queryable;
  log?: Logger;
  auth?: AuthOptions;
  /** The built web app to serve beside the API (production); absent in development, where Vite serves it. */
  webDir?: string;
  /**
   * How many proxies in front of the API to trust for the client's address (`X-Forwarded-For`): 1 behind
   * Caddy. 0 (the default) uses the connection's address, so a client cannot claim another address.
   */
  trustProxy?: number;
}

/** Builds the Express application. Kept apart from `server.ts` so tests use it without opening a port. */
export function createApp({
  db,
  log = silentLogger,
  auth = DEFAULT_AUTH,
  webDir,
  trustProxy = 0,
}: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy === 0 ? false : trustProxy);
  app.use(requestId);
  app.use(requestLog(log));
  app.use(securityHeaders);
  // Imports are larger: their routes read the body themselves, once the session is checked (catalogue.routes).
  const json = express.json({ limit: BODY_LIMIT });
  app.use((req, res, next) => (req.path.startsWith(IMPORTS_PATH) ? next() : json(req, res, next)));

  const openApiDocument = buildOpenApiDocument();
  const api = Router();
  api.get('/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });
  api.get('/openapi.json', (_req, res) => {
    res.json(openApiDocument);
  });
  const limits = { idleTimeoutMinutes: auth.idleTimeoutMinutes, absoluteTimeoutHours: auth.absoluteTimeoutHours };
  const guard = sessionGuard(db, limits);
  // One count of wrong credentials per computer, whether typed to sign in or to approve (ADR-0010).
  const limiter = auth.limiter ?? new AttemptLimiter(CLIENT_LIMIT);
  api.use(systemRoutes(db, guard, log));
  api.use(organizationRoutes(db, guard));
  api.use(
    authRoutes({
      db,
      limits,
      limiter,
      cookieSecure: auth.cookieSecure,
      twoStepKey: auth.twoStepKey ?? randomBytes(32),
    }),
  );
  api.use(accessRoutes(db, guard));
  api.use(usersRoutes(db, guard));
  api.use(settingsRoutes(db, guard));
  api.use(referenceRoutes(db, guard));
  api.use(catalogueRoutes(db, guard));
  api.use(pricingRoutes(db, guard));
  // Inventory's batch trace names receipts through purchasing, which depends on inventory, not the reverse.
  api.use(
    inventoryRoutes(db, guard, {
      limiter,
      lookups: {
        GRN: goodsReceiptRefs,
        SUR: supplierReturnRefs,
        SAL: saleRefs,
        SRT: saleReturnRefs,
        VOD: saleVoidRefs,
      },
    }),
  );
  api.use(suppliersRoutes(db, guard));
  api.use(customersRoutes(db, guard));
  api.use(patientsRoutes(db, guard));
  api.use(prescribersRoutes(db, guard));
  api.use(prescriptionsRoutes(db, guard));
  api.use(financeRoutes(db, guard));
  api.use(shiftsRoutes(db, guard));
  api.use(salesRoutes(db, guard, limiter));
  api.use(purchasingRoutes(db, guard));
  api.use(payablesRoutes(db, guard, limiter));
  api.use(expensesRoutes(db, guard, limiter));
  api.use(receivablesRoutes(db, guard, limiter));
  api.use(taxRoutes(db, guard, limiter));
  api.use(pnlRoutes(db, guard));
  api.use(reportsRoutes(db, guard));
  api.use(dashboardRoutes(db, guard));
  api.use(alertsRoutes(db, guard));
  api.use(auditRoutes(db, guard));
  app.use(API_BASE_PATH, noStore, api);
  if (webDir) app.use(webApp(webDir));

  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
