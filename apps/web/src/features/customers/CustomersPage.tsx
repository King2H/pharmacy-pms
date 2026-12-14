import { Money, type CustomerQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/index.js';
import { useCustomers } from './queries.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/**
 * Credit customers (#85): found by part of the name, code, TIN or phone, never picked from a list, since there may
 * be thousands. Finance adds and edits them; the counter and report readers look them up. The search is kept in
 * the address, so Back returns to it.
 */
export function CustomersPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const { permissions } = useSignedIn();
  const canManage = permissions.includes('finance.manage');
  const canSeeStatements = canManage || permissions.includes('reports.all');
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [query, setQuery] = useState<Partial<CustomerQuery>>({ status: 'active', page: 1, pageSize: PAGE_SIZE });
  const customers = useCustomers({ ...query, search: search || undefined });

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
        <h1 id="page-title">{t('customers.title')}</h1>
        {canManage && (
          <Link className="button primary" to="/customers/new">
            {t('customers.add')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('customers.filters')}>
        <div className="field">
          <label htmlFor="customer-search">{t('customers.search')}</label>
          <input
            id="customer-search"
            type="search"
            autoFocus
            autoComplete="off"
            value={searchText}
            aria-describedby="customer-search-hint"
            onChange={(event) => setSearchText(event.target.value)}
          />
          <p id="customer-search-hint" className="field-hint">
            {t('customers.searchHint')}
          </p>
        </div>
        <SelectField
          label={t('products.status')}
          value={query.status}
          onChange={(event) =>
            setQuery((current) => ({ ...current, status: event.target.value as CustomerQuery['status'], page: 1 }))
          }
        >
          <option value="active">{t('products.statuses.active')}</option>
          <option value="inactive">{t('products.statuses.inactive')}</option>
          <option value="all">{t('products.statuses.all')}</option>
        </SelectField>
      </div>
      <QueryState query={customers}>
        {({ customers: list, total }) => {
          const page = query.page ?? 1;
          const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
          const last = Math.min(page * PAGE_SIZE, total);
          return (
            <>
              <p role="status">{t('customers.showing', { first, last, total })}</p>
              {list.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('customers.code')}</th>
                      <th scope="col">{t('customers.name')}</th>
                      <th scope="col">{t('customers.tin')}</th>
                      <th scope="col">{t('customers.phone')}</th>
                      <th scope="col" className="number">
                        {t('customers.creditLimit')}
                      </th>
                      <th scope="col">{t('admin.active')}</th>
                      {canSeeStatements && <th scope="col">{t('statement.title')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((customer) => (
                      <tr key={customer.id}>
                        <td>
                          <code>{customer.code}</code>
                        </td>
                        <td>
                          {canManage ? (
                            <Link to={`/customers/${customer.id}/edit`}>{customer.name}</Link>
                          ) : (
                            customer.name
                          )}
                        </td>
                        <td>{customer.tin ?? t('common.none')}</td>
                        <td>{customer.phone ?? t('common.none')}</td>
                        <td className="number">{Money.of(customer.creditLimit).format(language)}</td>
                        <td>{customer.isActive ? t('common.yes') : t('common.no')}</td>
                        {canSeeStatements && (
                          <td>
                            <Link
                              to={`/customers/${customer.id}/statement`}
                              aria-label={t('statement.of', { name: customer.name })}
                            >
                              {t('statement.open')}
                            </Link>
                          </td>
                        )}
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
