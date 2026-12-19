import { useQuery } from '@tanstack/react-query';
import { homeApi } from './api.js';

/** The dashboard is read again every minute while the page is open (#139); nothing of it is stored. */
export const DASHBOARD_REFRESH_MS = 60_000;

export const homeKeys = {
  all: ['home'] as const,
  dashboard: () => [...homeKeys.all, 'dashboard'] as const,
};

export const useDashboard = () =>
  useQuery({
    queryKey: homeKeys.dashboard(),
    queryFn: ({ signal }) => homeApi.dashboard(signal),
    refetchInterval: DASHBOARD_REFRESH_MS,
  });
