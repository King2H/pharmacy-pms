import type { SystemStatusResponse } from '@pms/shared';
import { api } from '../../lib/api.js';

export const systemApi = {
  status: (signal?: AbortSignal) => api.get<SystemStatusResponse>('/system/status', { signal }),
};
