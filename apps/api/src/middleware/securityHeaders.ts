import { API_BASE_PATH } from '@pms/shared';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';

/** Where browsers send Content Security Policy violations (#181). */
export const CSP_REPORT_PATH = `${API_BASE_PATH}/csp-reports`;

/**
 * The app loads only its own scripts, styles, fonts and images, so the policy names nothing else (#181).
 * No `'unsafe-inline'`: React sets the few inline styles through the DOM, which the policy does not govern.
 * `report-uri` is for Firefox; Chromium browsers use `report-to` and the Reporting-Endpoints header.
 */
const helmetWithPolicy = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'none'"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'"],
      upgradeInsecureRequests: [],
      reportUri: [CSP_REPORT_PATH],
      reportTo: ['csp'],
    },
  },
  xFrameOptions: { action: 'deny' },
});

/** Helmet's security headers with the app's own policy, and where its violations are reported. */
export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.set('Reporting-Endpoints', `csp="${CSP_REPORT_PATH}"`);
  helmetWithPolicy(req, res, next);
}

/** API answers hold patient and sales data: a shared counter PC's browser keeps none of them (#181). */
export function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.set('Cache-Control', 'no-store');
  next();
}
