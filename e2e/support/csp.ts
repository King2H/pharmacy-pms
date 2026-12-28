import { test as base, expect, type BrowserContext } from '@playwright/test';

/**
 * Collects what breaks the Content Security Policy (#181) in a browser context: the browser's own console
 * message and the page's `securitypolicyviolation` event, which a script added by Playwright reports.
 */
export async function watchCsp(context: BrowserContext): Promise<string[]> {
  const violations: string[] = [];
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(`CSP violation: ${event.effectiveDirective} blocked ${event.blockedURI || 'inline'}`);
    });
  });
  context.on('console', (message) => {
    const text = message.text();
    if (text.startsWith('CSP violation:') || text.includes('Content Security Policy')) violations.push(text);
  });
  return violations;
}

/** The journeys' `test`: each fails if its page broke the policy, so a tightened policy cannot break a screen unseen. */
export const test = base.extend<{ cspGuard: void }>({
  cspGuard: [
    async ({ context }, use) => {
      const violations = await watchCsp(context);
      await use();
      expect(violations, 'the page broke the Content Security Policy').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
