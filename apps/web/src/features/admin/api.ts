import type {
  AuditEventListResponse,
  PermissionList,
  Role,
  SettingsResponse,
  UpdateRoleRequest,
  User,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const adminApi = {
  users: (signal?: AbortSignal) => api.get<User[]>('/users', { signal }),
  roles: (signal?: AbortSignal) => api.get<Role[]>('/roles', { signal }),
  updateRole: (id: string, body: UpdateRoleRequest) => api.patch<Role>(`/roles/${id}`, body),
  permissions: (signal?: AbortSignal) => api.get<PermissionList>('/permissions', { signal }),
  settings: (signal?: AbortSignal) => api.get<SettingsResponse>('/settings', { signal }),
  auditEvents: (before: string | undefined, signal?: AbortSignal) =>
    api.get<AuditEventListResponse>('/audit-events', { query: { before, limit: 50 }, signal }),
};
