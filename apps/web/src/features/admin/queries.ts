import type { UpdateRoleRequest } from '@pms/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminApi } from './api.js';

export const adminKeys = {
  all: ['admin'] as const,
  users: () => [...adminKeys.all, 'users'] as const,
  roles: () => [...adminKeys.all, 'roles'] as const,
  permissions: () => [...adminKeys.all, 'permissions'] as const,
  settings: () => [...adminKeys.all, 'settings'] as const,
  audit: () => [...adminKeys.all, 'audit'] as const,
};

export const useUsers = () =>
  useQuery({ queryKey: adminKeys.users(), queryFn: ({ signal }) => adminApi.users(signal) });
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

export const useAuditEvents = () =>
  useInfiniteQuery({
    queryKey: adminKeys.audit(),
    queryFn: ({ pageParam, signal }) => adminApi.auditEvents(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
  });
