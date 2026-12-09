import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { App } from '../App.js';
import { createQueryClient } from '../app/queryClient.js';
import { routes } from '../app/routes.js';
import { createI18n, type Language } from '../i18n/index.js';

/** The whole app at `path`, in memory, with a fresh cache: what a user would see after opening that address. */
export function renderApp(path = '/', language: Language = 'en') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const i18n = createI18n(language);
  const queryClient = createQueryClient();
  const view = render(<App router={router} queryClient={queryClient} i18n={i18n} />);
  return { ...view, router, i18n, queryClient };
}
