import type { BranchLocationEntry, CreateStockCountBody } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { Button, PageContainer, PageHeader, Radio, Textarea } from '../../components/ui/index.js';
import {
  fieldError,
  fieldHint,
  fieldLabel,
  fieldStack,
  formActions,
  formAlert,
  formPanel,
} from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import {
  localName,
  ProductPicker,
  ReferencePicker,
  type PickedProduct,
  type PickedReference,
} from '../catalogue/index.js';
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
  const [locationId, setLocationId] = useState('');
  const [products, setProducts] = useState<Products>('all');
  const [category, setCategory] = useState<PickedReference | null>(null);
  const categoryId = category?.id ?? '';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/stock-counts', label: t('counts.back') }}
          title={<span id="page-title">{t('counts.addTitle')}</span>}
          description={t('counts.startExplain')}
        />
        <form
          noValidate
          className={`${formPanel} flex max-w-2xl flex-col gap-4`}
          onSubmit={(event) => {
            event.preventDefault();
            void submit().catch(() => undefined);
          }}
        >
          {failure && (
            <p role="alert" className={`${formAlert} mb-0`}>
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
          <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
            <legend className={`${fieldLabel} mb-1 p-0`}>{t('counts.products')}</legend>
            {(['all', 'category', 'chosen'] as const).map((option) => (
              <Radio
                key={option}
                name="products"
                value={option}
                checked={products === option}
                onChange={() => setProducts(option)}
                label={t(`counts.productScopes.${option}`)}
              />
            ))}
          </fieldset>
          {products === 'category' && (
            <ReferencePicker
              kind="categories"
              label={t('counts.category')}
              value={category}
              onChange={setCategory}
              required
              error={missing && !categoryId ? t('errors.required') : undefined}
            />
          )}
          {products === 'chosen' && (
            <div className={fieldStack}>
              <ProductPicker
                onPick={(product) =>
                  setChosen((current) => (current.some((p) => p.id === product.id) ? current : [...current, product]))
                }
              />
              {chosen.length === 0 ? (
                <p className={missing ? fieldError : fieldHint}>{t('counts.chooseProducts')}</p>
              ) : (
                <ul aria-label={t('counts.chosen')} className="m-0 flex list-none flex-col gap-1 p-0">
                  {chosen.map((product) => (
                    <li key={product.id} className="flex flex-wrap items-center gap-2 text-body">
                      {product.brandName} ({product.internalCode})
                      <Button
                        variant="quiet"
                        aria-label={t('counts.removeProduct', { product: product.brandName })}
                        onClick={() => setChosen((current) => current.filter((p) => p.id !== product.id))}
                      >
                        {t('counts.remove')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className={fieldStack}>
            <label htmlFor="count-note" className={fieldLabel}>
              {t('counts.note')}
            </label>
            <Textarea
              id="count-note"
              rows={2}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div className={`${formActions} mt-2`}>
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {t('counts.start')}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
  );
}
