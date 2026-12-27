import type { CreateUserRequest, UpdateRoleRequest, UpdateUserRequest } from '@pms/shared';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminApi, type AuditFilter } from './api.js';

export const adminKeys = {
  all: ['admin'] as const,
  users: (search = '') => [...adminKeys.all, 'users', search] as const,
  roles: () => [...adminKeys.all, 'roles'] as const,
  permissions: () => [...adminKeys.all, 'permissions'] as const,
  settings: () => [...adminKeys.all, 'settings'] as const,
  audit: (filter: AuditFilter = {}) => [...adminKeys.all, 'audit', filter] as const,
};

export const useUsers = (search = '', enabled = true) =>
  useQuery({
    queryKey: adminKeys.users(search),
    queryFn: ({ signal }) => adminApi.users(search, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

/** Any change to a user is read again in every list of users (the audit log's user filter included). */
function useUserMutation<Body, Result>(send: (body: Body) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: () => client.invalidateQueries({ queryKey: [...adminKeys.all, 'users'] }),
  });
}
export const useCreateUser = () => useUserMutation((body: CreateUserRequest) => adminApi.createUser(body));
export const useUpdateUser = (id: string) =>
  useUserMutation((body: UpdateUserRequest) => adminApi.updateUser(id, body));
export const useResetPassword = (id: string) => useUserMutation((_: void) => adminApi.resetPassword(id));
export const useResetTwoStep = (id: string) => useUserMutation((_: void) => adminApi.resetTwoStep(id));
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
