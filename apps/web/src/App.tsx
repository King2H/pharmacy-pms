import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { i18n as I18n } from 'i18next';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { createQueryClient } from './app/queryClient.js';
import { routes } from './app/routes.js';
import { createI18n } from './i18n/index.js';

type Router = ReturnType<typeof createBrowserRouter>;

/** The providers and the router. Tests pass their own router (in memory), query client and i18n. */
export function App(props: { router?: Router; queryClient?: QueryClient; i18n?: I18n }) {
  const [router] = useState(() => props.router ?? createBrowserRouter(routes));
  const [queryClient] = useState(() => props.queryClient ?? createQueryClient());
  const [i18n] = useState(() => props.i18n ?? createI18n());
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  );
}
