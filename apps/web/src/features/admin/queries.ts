import type { UpdateRoleRequest } from '@pms/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminApi, type AuditFilter } from './api.js';

export const adminKeys = {
  all: ['admin'] as const,
  users: () => [...adminKeys.all, 'users'] as const,
  roles: () => [...adminKeys.all, 'roles'] as const,
  permissions: () => [...adminKeys.all, 'permissions'] as const,
  settings: () => [...adminKeys.all, 'settings'] as const,
  audit: (filter: AuditFilter = {}) => [...adminKeys.all, 'audit', filter] as const,
};

export const useUsers = (enabled = true) =>
  useQuery({ queryKey: adminKeys.users(), queryFn: ({ signal }) => adminApi.users(signal), enabled });
export const useRoles = () =>
  useQuery({ queryKey: adminKeys.roles(), queryFn: ({ signal }) => adminApi.roles(signal) });
export function useUpdateRole(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateRoleRequest) => adminApi.updateRole(id, body),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: adminKeys.roles() });
    },
  });
}
export const useSettings = () =>
  useQuery({ queryKey: adminKeys.settings(), queryFn: ({ signal }) => adminApi.settings(signal) });

export const useAuditEvents = (filter: AuditFilter) =>
  useInfiniteQuery({
    queryKey: adminKeys.audit(filter),
    queryFn: ({ pageParam, signal }) => adminApi.auditEvents(filter, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
  });
