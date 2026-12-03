/** Every API address starts with this. The web app calls nothing else (Phase 1 §10.1). */
export const API_BASE_PATH = '/api/v1';

/** `GET /api/v1/health`: answers when the API process is up. */
export interface HealthResponse {
  status: 'ok';
}

/** Builds an API address from a path relative to the versioned base, e.g. `apiPath('/health')`. */
export function apiPath(path: string): string {
  if (!path.startsWith('/')) {
    throw new Error(`API path must start with "/": ${path}`);
  }
  return `${API_BASE_PATH}${path}`;
}
