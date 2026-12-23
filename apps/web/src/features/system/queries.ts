import { useQuery } from '@tanstack/react-query';
import { systemApi } from './api.js';

/** Read again every five minutes, so a banner appears without a reload once a backup is overdue. */
export const STATUS_POLL_MS = 5 * 60_000;

export const systemKeys = {
  all: ['system'] as const,
  status: () => [...systemKeys.all, 'status'] as const,
};

export const useSystemStatus = (enabled = true) =>
  useQuery({
    queryKey: systemKeys.status(),
    queryFn: ({ signal }) => systemApi.status(signal),
    refetchInterval: STATUS_POLL_MS,
    enabled,
  });
