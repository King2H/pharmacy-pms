import type {
  CashMovementRequest,
  CloseShiftRequest,
  OpenShiftRequest,
  ShiftQuery,
  UpdateCashDrawerRequest,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { shiftsApi } from './api.js';

export const shiftKeys = {
  all: ['shifts'] as const,
  drawers: () => [...shiftKeys.all, 'drawers'] as const,
  list: (query: Partial<ShiftQuery>) => [...shiftKeys.all, 'list', query] as const,
  current: () => [...shiftKeys.all, 'current'] as const,
  one: (id: string) => [...shiftKeys.all, 'one', id] as const,
};

export const useDrawers = () =>
  useQuery({ queryKey: shiftKeys.drawers(), queryFn: ({ signal }) => shiftsApi.drawers(signal) });

export const useShifts = (query: Partial<ShiftQuery>) =>
  useQuery({
    queryKey: shiftKeys.list(query),
    queryFn: ({ signal }) => shiftsApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useCurrentShift = () =>
  useQuery({ queryKey: shiftKeys.current(), queryFn: ({ signal }) => shiftsApi.current(signal) });

export const useShift = (id: string | undefined) =>
  useQuery({
    queryKey: shiftKeys.one(id ?? ''),
    queryFn: ({ signal }) => shiftsApi.one(id as string, signal),
    enabled: id !== undefined,
  });

/** Every change to a shift or drawer refreshes them all: they are few, and read together. */
function useShiftMutation<T, R>(fn: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => client.invalidateQueries({ queryKey: shiftKeys.all }) });
}

export const useCreateDrawer = () => useShiftMutation((body: { name: string }) => shiftsApi.createDrawer(body));
export const useUpdateDrawer = () =>
  useShiftMutation(({ id, body }: { id: string; body: UpdateCashDrawerRequest }) => shiftsApi.updateDrawer(id, body));
export const useOpenShift = () => useShiftMutation((body: OpenShiftRequest) => shiftsApi.open(body));
export const useMoveCash = (id: string) =>
  useShiftMutation((body: CashMovementRequest) => shiftsApi.moveCash(id, body));
export const useCloseShift = (id: string) =>
  useShiftMutation((body: Pick<CloseShiftRequest, 'denominations'> & { varianceNote?: string }) =>
    shiftsApi.close(id, body),
  );
