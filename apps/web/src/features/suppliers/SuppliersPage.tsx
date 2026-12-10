import type { SupplierQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/index.js';
import { useSuppliers } from './queries.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/**
 * The supplier list (#50): purchasing and finance find a supplier by part of its name, code, TIN or licence
 * number; purchasing adds and imports from here. The search is kept in the address, so Back returns to it.
 */
export function SuppliersPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [query, setQuery] = useState<Partial<SupplierQuery>>({ status: 'active', page: 1, pageSize: PAGE_SIZE });
  const suppliers = useSuppliers({ ...query, search: search || undefined });

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchText.trim();
      if (trimmed === search) return;
      setParams(trimmed ? { q: trimmed } : {}, { replace: true });
      setQuery((current) => ({ ...current, page: 1 }));
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('suppliers.title')}</h1>
        {permissions.includes('purchasing.manage') && (
          <div>
            <Link className="button" to="/suppliers/import">
              {t('imports.open')}
            </Link>{' '}
            <Link className="button primary" to="/suppliers/new">
              {t('suppliers.add')}
            </Link>
          </div>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('suppliers.filters')}>
        <div className="field">
          <label htmlFor="supplier-search">{t('suppliers.search')}</label>
          <input
            id="supplier-search"
            type="search"
            autoFocus
            autoComplete="off"
            value={searchText}
            aria-describedby="supplier-search-hint"
            onChange={(event) => setSearchText(event.target.value)}
          />
          <p id="supplier-search-hint" className="field-hint">
            {t('suppliers.searchHint')}
          </p>
        </div>
        <SelectField
          label={t('products.status')}
          value={query.status}
          onChange={(event) =>
            setQuery((current) => ({ ...current, status: event.target.value as SupplierQuery['status'], page: 1 }))
          }
        >
          <option value="active">{t('products.statuses.active')}</option>
          <option value="inactive">{t('products.statuses.inactive')}</option>
          <option value="all">{t('products.statuses.all')}</option>
        </SelectField>
      </div>
      <QueryState query={suppliers}>
        {({ suppliers: list, total }) => {
          const page = query.page ?? 1;
          const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
          const last = Math.min(page * PAGE_SIZE, total);
          return (
            <>
              <p role="status">{t('suppliers.showing', { first, last, total })}</p>
              {list.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('suppliers.code')}</th>
                      <th scope="col">{t('suppliers.name')}</th>
                      <th scope="col">{t('suppliers.tin')}</th>
                      <th scope="col">{t('suppliers.phone')}</th>
                      <th scope="col">{t('suppliers.paymentTerms')}</th>
                      <th scope="col">{t('admin.active')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((supplier) => (
                      <tr key={supplier.id}>
                        <td>
                          <code>{supplier.code}</code>
                        </td>
                        <td>
                          <Link to={`/suppliers/${supplier.id}`}>{supplier.name}</Link>
                        </td>
                        <td>{supplier.tin ?? t('common.none')}</td>
                        <td>{supplier.phone ?? t('common.none')}</td>
                        <td>{t('suppliers.terms', { count: supplier.paymentTermsDays })}</td>
                        <td>{supplier.isActive ? t('common.yes') : t('common.no')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <nav className="pager" aria-label={t('products.pages')}>
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setQuery((current) => ({ ...current, page: page - 1 }))}
                >
                  {t('products.previous')}
                </button>
                <button
                  type="button"
                  disabled={last >= total}
                  onClick={() => setQuery((current) => ({ ...current, page: page + 1 }))}
                >
                  {t('products.next')}
                </button>
              </nav>
            </>
          );
        }}
      </QueryState>
    </section>
  );
}
