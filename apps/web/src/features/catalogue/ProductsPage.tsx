import { PRODUCT_CLASSES, type ProductClass, type ProductQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/queries.js';
import { localName, strengthOf } from './labels.js';
import { useProducts, useReferenceEntries } from './queries.js';

const PAGE_SIZE = 50;

/** The product list (#38): every signed-in user can search it; catalogue managers add from here. */
export function ProductsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const categories = useReferenceEntries('categories');
  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState<Partial<ProductQuery>>({ status: 'active', page: 1, pageSize: PAGE_SIZE });
  const products = useProducts(query);
  const filter = (changes: Partial<ProductQuery>) => setQuery((current) => ({ ...current, ...changes, page: 1 }));

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('products.title')}</h1>
        {permissions.includes('catalog.manage') && (
          <Link className="button primary" to="/products/new">
            {t('products.add')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('products.filters')}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            filter({ search: searchText.trim() || undefined });
          }}
        >
          <div className="field">
            <label htmlFor="product-search">{t('products.search')}</label>
            <input
              id="product-search"
              type="search"
              value={searchText}
              aria-describedby="product-search-hint"
              onChange={(event) => setSearchText(event.target.value)}
            />
            <p id="product-search-hint" className="field-hint">
              {t('products.searchHint')}
            </p>
          </div>
          <button type="submit">{t('products.searchButton')}</button>
        </form>
        <SelectField
          label={t('products.category')}
          value={query.categoryId ?? ''}
          onChange={(event) => filter({ categoryId: event.target.value || undefined })}
        >
          <option value="">{t('products.all')}</option>
          {(categories.data ?? []).map((category) => (
            <option key={category.id} value={category.id}>
              {localName(category, i18n.language)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('products.productClass')}
          value={query.productClass ?? ''}
          onChange={(event) => filter({ productClass: (event.target.value || undefined) as ProductClass | undefined })}
        >
          <option value="">{t('products.all')}</option>
          {PRODUCT_CLASSES.map((code) => (
            <option key={code} value={code}>
              {t(`products.classes.${code}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('products.status')}
          value={query.status}
          onChange={(event) => filter({ status: event.target.value as ProductQuery['status'] })}
        >
          <option value="active">{t('products.statuses.active')}</option>
          <option value="inactive">{t('products.statuses.inactive')}</option>
          <option value="all">{t('products.statuses.all')}</option>
        </SelectField>
      </div>
      <QueryState query={products}>
        {({ products: list, total }) => {
          const page = query.page ?? 1;
          const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
          const last = Math.min(page * PAGE_SIZE, total);
          return (
            <>
              <p role="status">{t('products.showing', { first, last, total })}</p>
              {list.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('products.internalCode')}</th>
                      <th scope="col">{t('products.brandName')}</th>
                      <th scope="col">{t('products.generic')}</th>
                      <th scope="col">{t('products.strength')}</th>
                      <th scope="col">{t('products.dosageForm')}</th>
                      <th scope="col">{t('products.productClass')}</th>
                      <th scope="col">{t('admin.active')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((product) => (
                      <tr key={product.id}>
                        <td>
                          <code>{product.internalCode}</code>
                        </td>
                        <td>
                          <Link to={`/products/${product.id}`}>{product.brandName}</Link>
                        </td>
                        <td>{product.generic?.innName ?? t('common.none')}</td>
                        <td>{strengthOf(product) || t('common.none')}</td>
                        <td>{localName(product.dosageForm, i18n.language) || t('common.none')}</td>
                        <td>{t(`products.classes.${product.productClass}`)}</td>
                        <td>{product.isActive ? t('common.yes') : t('common.no')}</td>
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
