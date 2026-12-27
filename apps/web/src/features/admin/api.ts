import type {
  AuditEventListResponse,
  AuditEventQuery,
  CreateUserRequest,
  PermissionList,
  Role,
  SettingsResponse,
  TemporaryPasswordResponse,
  UpdateRoleRequest,
  UpdateUserRequest,
  User,
} from '@pms/shared';
import { api } from '../../lib/api.js';

/** What the audit log is filtered by. */
export type AuditFilter = Partial<Pick<AuditEventQuery, 'action' | 'userId' | 'from' | 'to' | 'patient'>>;

export const adminApi = {
  users: (search: string, signal?: AbortSignal, limit?: number) =>
    api.get<User[]>('/users', { query: { search: search || undefined, limit }, signal }),
  createUser: (body: CreateUserRequest) => api.post<TemporaryPasswordResponse>('/users', body),
  updateUser: (id: string, body: UpdateUserRequest) => api.patch<User>(`/users/${id}`, body),
  resetPassword: (id: string) => api.post<TemporaryPasswordResponse>(`/users/${id}/reset-password`, {}),
  resetTwoStep: (id: string) => api.post<User>(`/users/${id}/two-step/reset`, {}),
  roles: (signal?: AbortSignal) => api.get<Role[]>('/roles', { signal }),
  updateRole: (id: string, body: UpdateRoleRequest) => api.patch<Role>(`/roles/${id}`, body),
  permissions: (signal?: AbortSignal) => api.get<PermissionList>('/permissions', { signal }),
  settings: (signal?: AbortSignal) => api.get<SettingsResponse>('/settings', { signal }),
  auditEvents: (filter: AuditFilter, before: string | undefined, signal?: AbortSignal) =>
    api.get<AuditEventListResponse>('/audit-events', { query: { ...filter, before, limit: 50 }, signal }),
};
