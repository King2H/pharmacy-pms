import { expect, type APIRequestContext } from '@playwright/test';

/** JSON calls as the signed-in user, with the CSRF token their session gives. */
export async function api(request: APIRequestContext) {
  const session = await (await request.get('/api/v1/auth/session')).json();
  const headers = { 'X-CSRF-Token': session.csrfToken };
  return {
    branchId: session.branch.id as string,
    async get(path: string) {
      const response = await request.get(`/api/v1${path}`);
      expect(response.status(), `GET ${path}: ${await response.text()}`).toBe(200);
      return response.json();
    },
    async put(path: string, data: object) {
      const response = await request.put(`/api/v1${path}`, { headers, data });
      expect(response.status(), `PUT ${path}: ${await response.text()}`).toBe(200);
      return response.json();
    },
    async post(path: string, data: object, status?: number) {
      const response = await request.post(`/api/v1${path}`, { headers, data });
      expect([status ?? 200, status ?? 201], `POST ${path}: ${await response.text()}`).toContain(response.status());
      return response.status() === 204 ? null : response.json();
    },
  };
}
