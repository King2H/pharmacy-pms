import { REFERENCE_KIND_CODES } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Navigate, useSearchParams, type RouteObject } from 'react-router';
import { AuditPage } from '../features/admin/AuditPage.js';
import { RolesPage } from '../features/admin/RolesPage.js';
import { SettingsPage } from '../features/admin/SettingsPage.js';
import { UsersPage } from '../features/admin/UsersPage.js';
import { GenericsPage } from '../features/catalogue/GenericsPage.js';
import { ProductFormPage } from '../features/catalogue/ProductFormPage.js';
import { ProductImportPage } from '../features/catalogue/ProductImportPage.js';
import { MarkupCapsPage } from '../features/pricing/MarkupCapsPage.js';
import { LabelsPage } from '../features/catalogue/LabelsPage.js';
import { ProductPage } from '../features/catalogue/ProductPage.js';
import { ProductsPage } from '../features/catalogue/ProductsPage.js';
import { ReferencePage } from '../features/catalogue/ReferencePage.js';
import { LoginPage } from '../features/auth/LoginPage.js';
import { useSession } from '../features/auth/queries.js';
import { HomePage } from '../features/home/HomePage.js';
import { Guarded } from './Guarded.js';
import { SessionGate } from './SessionGate.js';

/** Back to where the user was going, but only within the app. */
function safeNext(next: string | null): string {
  return next?.startsWith('/') && !next.startsWith('//') ? next : '/';
}

function LoginRoute() {
  const { t } = useTranslation();
  const session = useSession();
  const [params] = useSearchParams();
  if (session.isPending)
    return (
      <p role="status" className="splash">
        {t('common.loading')}
      </p>
    );
  if (session.data) return <Navigate to={safeNext(params.get('next'))} replace />;
  return <LoginPage />;
}

function NotFound() {
  const { t } = useTranslation();
  return <p role="alert">{t('common.notFound')}</p>;
}

const guarded = (path: string, element: React.ReactNode) => ({
  path: path.slice(1),
  element: <Guarded path={path}>{element}</Guarded>,
});

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginRoute /> },
  {
    path: '/',
    element: <SessionGate />,
    children: [
      { index: true, element: <HomePage /> },
      {
        path: 'products',
        children: [
          { index: true, element: <ProductsPage /> },
          {
            path: 'new',
            element: (
              <Guarded path="/products/new">
                <ProductFormPage />
              </Guarded>
            ),
          },
          {
            path: 'import',
            element: (
              <Guarded path="/products/import">
                <ProductImportPage />
              </Guarded>
            ),
          },
          { path: ':id', element: <ProductPage /> },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/products/:id/edit">
                <ProductFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/labels',
            element: (
              <Guarded path="/products/:id/labels">
                <LabelsPage />
              </Guarded>
            ),
          },
        ],
      },
      guarded('/generics', <GenericsPage />),
      guarded('/markup-caps', <MarkupCapsPage />),
      {
        path: 'reference',
        children: [
          { index: true, element: <Navigate to={REFERENCE_KIND_CODES[0]} replace /> },
          {
            path: ':kind',
            element: (
              <Guarded path="/reference">
                <ReferencePage />
              </Guarded>
            ),
          },
        ],
      },
      guarded('/users', <UsersPage />),
      guarded('/roles', <RolesPage />),
      guarded('/settings', <SettingsPage />),
      guarded('/audit', <AuditPage />),
      { path: '*', element: <NotFound /> },
    ],
  },
];
