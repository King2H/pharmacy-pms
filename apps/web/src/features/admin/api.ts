import type {
  AuditEventListResponse,
  AuditEventQuery,
  PermissionList,
  Role,
  SettingsResponse,
  UpdateRoleRequest,
  User,
} from '@pms/shared';
import { api } from '../../lib/api.js';

/** What the audit log is filtered by. */
export type AuditFilter = Partial<Pick<AuditEventQuery, 'action' | 'userId' | 'from' | 'to'>>;

export const adminApi = {
  users: (signal?: AbortSignal) => api.get<User[]>('/users', { signal }),
  roles: (signal?: AbortSignal) => api.get<Role[]>('/roles', { signal }),
  updateRole: (id: string, body: UpdateRoleRequest) => api.patch<Role>(`/roles/${id}`, body),
  permissions: (signal?: AbortSignal) => api.get<PermissionList>('/permissions', { signal }),
  settings: (signal?: AbortSignal) => api.get<SettingsResponse>('/settings', { signal }),
  auditEvents: (filter: AuditFilter, before: string | undefined, signal?: AbortSignal) =>
    api.get<AuditEventListResponse>('/audit-events', { query: { ...filter, before, limit: 50 }, signal }),
};
