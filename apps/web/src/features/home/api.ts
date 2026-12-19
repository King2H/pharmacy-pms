import type { Dashboard } from '@pms/shared';
import { api } from '../../lib/api.js';

export const homeApi = {
  dashboard: (signal?: AbortSignal) => api.get<Dashboard>('/dashboard', { signal }),
};
