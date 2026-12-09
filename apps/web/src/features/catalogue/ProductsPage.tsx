import { PRODUCT_CLASSES, type ProductClass, type ProductQuery } from '@pms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/queries.js';
import { localName, strengthOf } from './labels.js';
import { productListQuery, useProducts, useReferenceEntries } from './queries.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause; Enter searches at once. */
const TYPING_PAUSE_MS = 250;

/**
 * The product list (#38, #41): every signed-in user can search it; catalogue managers add from here.
 * Keyboard-first: the search box has focus, "/" returns to it, results follow the typing, Enter opens a scanned
 * barcode, a typed code or a single result, and ↓ moves into the results. The search is kept in the address, so
 * Back from a product returns to the same results.
 */
export function ProductsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const navigate = useNavigate();
  const categories = useReferenceEntries('categories');
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [query, setQuery] = useState<Partial<ProductQuery>>({ status: 'active', page: 1, pageSize: PAGE_SIZE });
  const products = useProducts({ ...query, search: search || undefined });
  const filter = (changes: Partial<ProductQuery>) => setQuery((current) => ({ ...current, ...changes, page: 1 }));
  const searchBox = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLTableElement>(null);
  const client = useQueryClient();

  const searchFor = (text: string) => {
    const trimmed = text.trim();
    if (trimmed === search) return;
    setParams(trimmed ? { q: trimmed } : {}, { replace: true });
    setQuery((current) => ({ ...current, page: 1 }));
  };

  // Results follow the typing.
  useEffect(() => {
    const timer = setTimeout(() => searchFor(searchText), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });

  // "/" from anywhere on the page goes back to the search box.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== '/' || target.closest('input, select, textarea')) return;
      event.preventDefault();
      searchBox.current?.focus();
      searchBox.current?.select();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  /** Enter: search at once, and open the product of a scanned barcode, a typed code or a single result. */
  const openOrSearch = async () => {
    const text = searchText.trim();
    searchFor(text);
    if (!text) return;
    const found = await client.fetchQuery(productListQuery({ ...query, page: 1, search: text }));
    const target = found.exactMatch?.productId ?? (found.total === 1 ? found.products[0]?.id : undefined);
    if (target) void navigate(`/products/${target}`);
  };

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('products.title')}</h1>
        {permissions.includes('catalog.manage') && (
          <div>
            <Link className="button" to="/products/import">
              {t('imports.open')}
            </Link>{' '}
            <Link className="button primary" to="/products/new">
              {t('products.add')}
            </Link>
          </div>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('products.filters')}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void openOrSearch();
          }}
        >
          <div className="field">
            <label htmlFor="product-search">{t('products.search')}</label>
            <input
              id="product-search"
              ref={searchBox}
              type="search"
              autoFocus
              autoComplete="off"
              value={searchText}
              aria-describedby="product-search-hint"
              aria-keyshortcuts="/"
              onChange={(event) => setSearchText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setSearchText('');
                  searchFor('');
                } else if (event.key === 'ArrowDown') {
                  const first = results.current?.querySelector<HTMLAnchorElement>('tbody a');
                  if (first) {
                    event.preventDefault();
                    first.focus();
                  }
                }
              }}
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
                <table ref={results} onKeyDown={moveBetweenResults}>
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

/** ↑ and ↓ move between the product links of the results; ↑ from the first goes back to the search box. */
function moveBetweenResults(event: React.KeyboardEvent<HTMLTableElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>('tbody a')];
  const at = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (at < 0) return;
  event.preventDefault();
  const next = at + (event.key === 'ArrowDown' ? 1 : -1);
  if (next < 0) document.getElementById('product-search')?.focus();
  else links[Math.min(next, links.length - 1)]?.focus();
}
