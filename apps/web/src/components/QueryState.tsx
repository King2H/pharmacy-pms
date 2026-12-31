import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../lib/errors.js';
import { Button, Loading, Notice } from './ui/index.js';

/** Loading and failure for a query, in one place; renders `children` once the data is there. */
export function QueryState<T>({
  query,
  children,
}: {
  query: { data: T | undefined; error: unknown; isPending: boolean; refetch: () => unknown };
  children: (data: T) => ReactNode;
}) {
  const { t } = useTranslation();
  if (query.isPending) return <Loading />;
  if (query.error || query.data === undefined)
    return (
      <Notice tone="critical" action={<Button onClick={() => void query.refetch()}>{t('common.retry')}</Button>}>
        <p className="m-0">
          {t('common.loadFailed')} {errorMessage(t, query.error)}
        </p>
      </Notice>
    );
  return <>{children(query.data)}</>;
}
