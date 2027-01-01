import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSignedIn } from '../features/auth/index.js';
import { canOpen, pageAt } from './navigation.js';

/** Opens the page at `path` only for a user the navigation rule lets in. */
export function Guarded({ path, children }: { path: string; children: ReactNode }) {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  if (!canOpen(pageAt(path), permissions))
    return (
      <p role="alert" className="m-0 text-body font-medium text-danger">
        {t('common.notAllowed')}
      </p>
    );
  return <>{children}</>;
}
