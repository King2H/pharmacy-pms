import type { BranchLocationEntry, CreateStockCountBody } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { localName, ProductPicker, useReferenceEntries, type PickedProduct } from '../catalogue/index.js';
import { useCreateStockCount, useLocations } from './queries.js';

type Products = 'all' | 'category' | 'chosen';

/** `/stock-counts/new`: start a count of a location or the whole branch, for every product, a category or a few. */
export function StockCountFormPage() {
  const locations = useLocations();
  return <QueryState query={locations}>{(all) => <CountScopeForm locations={all} />}</QueryState>;
}

function CountScopeForm({ locations }: { locations: BranchLocationEntry[] }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateStockCount();
  const categories = useReferenceEntries('categories');
  const [locationId, setLocationId] = useState('');
  const [products, setProducts] = useState<Products>('all');
  const [categoryId, setCategoryId] = useState('');
  const [chosen, setChosen] = useState<PickedProduct[]>([]);
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  const failure = create.error;
  const overlapping =
    failure instanceof ApiError && failure.code === 'STOCK_COUNT_OVERLAP' ? String(failure.details.number) : null;

  const submit = async () => {
    if ((products === 'category' && !categoryId) || (products === 'chosen' && chosen.length === 0)) {
      setMissing(true);
      return;
    }
    setMissing(false);
    const body: CreateStockCountBody = {
      locationId: locationId || null,
      categoryId: products === 'category' ? categoryId : null,
      productIds: products === 'chosen' ? chosen.map((product) => product.id) : [],
      note,
    };
    const count = await create.mutateAsync(body);
    await navigate(`/stock-counts/${count.id}`);
  };

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/stock-counts">{t('counts.back')}</Link>
      </p>
      <h1 id="page-title">{t('counts.addTitle')}</h1>
      <p className="muted">{t('counts.startExplain')}</p>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit().catch(() => undefined);
        }}
      >
        {failure && (
          <p role="alert" className="form-error">
            {errorMessage(t, failure)}
            {overlapping && ` ${t('counts.overlapWith', { number: overlapping })}`}
          </p>
        )}
        <SelectField label={t('counts.location')} value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          <option value="">{t('counts.allLocations')}</option>
          {locations
            .filter((location) => location.isActive)
            .map((location) => (
              <option key={location.id} value={location.id}>
                {localName(location, i18n.language)}
              </option>
            ))}
        </SelectField>
        <fieldset>
          <legend>{t('counts.products')}</legend>
          {(['all', 'category', 'chosen'] as const).map((option) => (
            <label key={option} className="choice">
              <input
                type="radio"
                name="products"
                value={option}
                checked={products === option}
                onChange={() => setProducts(option)}
              />{' '}
              {t(`counts.productScopes.${option}`)}
            </label>
          ))}
        </fieldset>
        {products === 'category' && (
          <SelectField
            label={t('counts.category')}
            value={categoryId}
            error={missing && !categoryId ? t('errors.required') : undefined}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">…</option>
            {(categories.data ?? [])
              .filter((entry) => entry.isActive)
              .map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {localName(entry, i18n.language)}
                </option>
              ))}
          </SelectField>
        )}
        {products === 'chosen' && (
          <>
            <ProductPicker
              onPick={(product) =>
                setChosen((current) => (current.some((p) => p.id === product.id) ? current : [...current, product]))
              }
            />
            {chosen.length === 0 ? (
              <p className={missing ? 'form-error' : 'muted'}>{t('counts.chooseProducts')}</p>
            ) : (
              <ul aria-label={t('counts.chosen')}>
                {chosen.map((product) => (
                  <li key={product.id}>
                    {product.brandName} ({product.internalCode}){' '}
                    <button
                      type="button"
                      aria-label={t('counts.removeProduct', { product: product.brandName })}
                      onClick={() => setChosen((current) => current.filter((p) => p.id !== product.id))}
                    >
                      {t('counts.remove')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <div className="field">
          <label htmlFor="count-note">{t('counts.note')}</label>
          <textarea
            id="count-note"
            rows={2}
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <button type="submit" className="primary" disabled={create.isPending}>
          {t('counts.start')}
        </button>
      </form>
    </section>
  );
}
