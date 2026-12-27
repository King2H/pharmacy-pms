import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { nextCode } from '../support/totp.js';

/**
 * A signed-in session for the ZAP baseline scan (#175, CA-10): the owner from the E2E journeys signs in with the
 * password and a two-step code, and the session cookie is kept for the scanner (e2e/zap-scan.sh). Run after the
 * journeys, on the same installation.
 */
test('a session for the security scan', async ({ request }) => {
  const signIn = await request.post('/api/v1/auth/login', {
    data: { username: 'selam', password: 'owner password 2026' },
  });
  expect(signIn.status(), await signIn.text()).toBe(200);
  const { csrfToken } = await (await request.get('/api/v1/auth/session')).json();
  const verified = await request.post('/api/v1/auth/two-step/verify', {
    headers: { 'X-CSRF-Token': csrfToken },
    data: { code: await nextCode('selam') },
  });
  expect(verified.status(), await verified.text()).toBe(200);
  const session = await request.get('/api/v1/auth/session');
  expect((await session.json()).secondFactor).not.toBe('code');
  const cookie = (await request.storageState()).cookies.find((entry) => entry.name === 'pms_session');
  expect(cookie, 'the session cookie').toBeDefined();
  // Read once by the scan script, which deletes it.
  const folder = join(import.meta.dirname, '..', '..', 'test-results', 'zap');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'session-cookie.txt'), `pms_session=${cookie!.value}`);
});
