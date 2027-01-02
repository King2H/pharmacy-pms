import { PRODUCT_CLASSES, type ProductClass, type ProductQuery } from '@pms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  Button,
  ButtonLink,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { besideFields, fieldHint, fieldLabel, fieldStack, textLink } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { localName, strengthOf } from './labels.js';
import { productListQuery, useProducts } from './queries.js';
import { ReferencePicker, type PickedReference } from './ReferencePicker.js';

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
  const [category, setCategory] = useState<PickedReference | null>(null);
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [query, setQuery] = useState<Partial<ProductQuery>>({ status: 'active', page: 1, pageSize: PAGE_SIZE });
  const products = useProducts({ ...query, search: search || undefined });
  const filter = (changes: Partial<ProductQuery>) => setQuery((current) => ({ ...current, ...changes, page: 1 }));
  const searchBox = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('products.title')}</span>}
          actions={
            permissions.includes('catalog.manage') && (
              <>
                <ButtonLink to="/products/import">{t('imports.open')}</ButtonLink>
                <ButtonLink variant="primary" to="/products/new">
                  {t('products.add')}
                </ButtonLink>
              </>
            )
          }
        />
        <FilterBar align="labels" role="search" label={t('products.filters')}>
          <form
            className="col-span-full m-0 flex items-start gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void openOrSearch();
            }}
          >
            <div className={`${fieldStack} max-w-160 flex-1`}>
              <label htmlFor="product-search" className={fieldLabel}>
                {t('products.search')}
              </label>
              <Input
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
              <p id="product-search-hint" className={fieldHint}>
                {t('products.searchHint')}
              </p>
            </div>
            <div className={besideFields}>
              <Button type="submit">{t('products.searchButton')}</Button>
            </div>
          </form>
          <ReferencePicker
            kind="categories"
            status="all"
            label={t('products.category')}
            value={category}
            onChange={(entry) => {
              setCategory(entry);
              filter({ categoryId: entry?.id });
            }}
          />
          <SelectField
            label={t('products.productClass')}
            value={query.productClass ?? ''}
            onChange={(event) =>
              filter({ productClass: (event.target.value || undefined) as ProductClass | undefined })
            }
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
        </FilterBar>
        <QueryState query={products}>
          {({ products: list, total }) => {
            const page = query.page ?? 1;
            const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
            const last = Math.min(page * PAGE_SIZE, total);
            return (
              <>
                <p role="status" className="mt-0 mb-4 text-body text-text-muted">
                  {t('products.showing', { first, last, total })}
                </p>
                {list.length > 0 && (
                  // The ↑/↓ keys move between the result links; the table is left unnamed so it adds no Tab stop.
                  <div ref={results} onKeyDown={moveBetweenResults}>
                    <Table>
                      <thead>
                        <tr>
                          <Th>{t('products.internalCode')}</Th>
                          <Th>{t('products.brandName')}</Th>
                          <Th>{t('products.generic')}</Th>
                          <Th>{t('products.strength')}</Th>
                          <Th>{t('products.dosageForm')}</Th>
                          <Th>{t('products.productClass')}</Th>
                          <Th>{t('admin.active')}</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((product) => (
                          <tr key={product.id}>
                            <Td>
                              <code>{product.internalCode}</code>
                            </Td>
                            <Td>
                              <Link to={`/products/${product.id}`} className={textLink}>
                                {product.brandName}
                              </Link>
                            </Td>
                            <Td>{product.generic?.innName ?? t('common.none')}</Td>
                            <Td>{strengthOf(product) || t('common.none')}</Td>
                            <Td>{localName(product.dosageForm, i18n.language) || t('common.none')}</Td>
                            <Td>{t(`products.classes.${product.productClass}`)}</Td>
                            <Td>{product.isActive ? t('common.yes') : t('common.no')}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                )}
                <nav className="flex flex-wrap items-center gap-2" aria-label={t('products.pages')}>
                  <Button disabled={page <= 1} onClick={() => setQuery((current) => ({ ...current, page: page - 1 }))}>
                    {t('products.previous')}
                  </Button>
                  <Button
                    disabled={last >= total}
                    onClick={() => setQuery((current) => ({ ...current, page: page + 1 }))}
                  >
                    {t('products.next')}
                  </Button>
                </nav>
              </>
            );
          }}
        </QueryState>
      </section>
    </PageContainer>
  );
}

/** ↑ and ↓ move between the product links of the results; ↑ from the first goes back to the search box. */
function moveBetweenResults(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>('tbody a')];
  const at = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (at < 0) return;
  event.preventDefault();
  const next = at + (event.key === 'ArrowDown' ? 1 : -1);
  if (next < 0) document.getElementById('product-search')?.focus();
  else links[Math.min(next, links.length - 1)]?.focus();
}
