import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/queries.js';
import { localName, strengthOf } from './labels.js';
import { PricesSection } from '../pricing/PricesSection.js';
import { StockLevelSection } from '../inventory/StockLevelSection.js';
import { useProduct, useUnits } from './queries.js';
import { unitName, UnitsSection } from './UnitsSection.js';

/** One product, as everyone sees it; catalogue managers can edit it from here. */
export function ProductPage() {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const { permissions } = useSignedIn();
  const product = useProduct(id);
  const units = useUnits(id);
  const base = units.data?.find((unit) => unit.factor === 1);
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/products">{t('products.backToList')}</Link>
      </p>
      <QueryState query={product}>
        {(p) => {
          const none = t('common.none');
          const rows: [string, string][] = [
            [t('products.internalCode'), p.internalCode],
            [t('products.generic'), p.generic?.innName ?? none],
            [t('products.strength'), strengthOf(p) || none],
            [t('products.dosageForm'), localName(p.dosageForm, i18n.language) || none],
            [t('products.route'), localName(p.route, i18n.language) || none],
            [t('products.category'), localName(p.category, i18n.language)],
            [t('products.therapeuticClass'), localName(p.therapeuticClass, i18n.language) || none],
            [t('products.manufacturer'), localName(p.manufacturer, i18n.language) || none],
            [t('products.country'), localName(p.country, i18n.language) || none],
            [t('products.storageCondition'), localName(p.storageCondition, i18n.language) || none],
            [
              t('products.productClass'),
              t(`products.classes.${p.productClass}`) +
                (p.controlledSchedule ? ` (${t(`products.schedules.${p.controlledSchedule}`)})` : ''),
            ],
            [t('products.taxCategory'), t(`products.taxCategories.${p.taxCategory}`)],
            [t('products.efdaRegNo'), p.efdaRegNo ?? none],
            [t('admin.active'), p.isActive ? t('common.yes') : t('common.no')],
          ];
          return (
            <>
              <div className="page-head">
                <h1 id="page-title">{p.brandName}</h1>
                {permissions.includes('catalog.manage') && (
                  <Link className="button" to={`/products/${p.id}/edit`}>
                    {t('products.edit')}
                  </Link>
                )}
              </div>
              <nav aria-label={t('products.sections')}>
                <ul className="section-links">
                  <li>
                    <a href="#units-title">{t('units.title')}</a>
                  </li>
                  <li>
                    <a href="#prices-title">{t('prices.title')}</a>
                  </li>
                  <li>
                    <a href="#stock-level-title">{t('stockLevel.short')}</a>
                  </li>
                </ul>
              </nav>
              <dl className="details">
                {rows.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <UnitsSection productId={p.id} canManage={permissions.includes('catalog.manage')} />
              <PricesSection productId={p.id} canChange={permissions.includes('prices.change')} />
              <StockLevelSection
                productId={p.id}
                baseUnit={base ? unitName(base, i18n.language) : null}
                canManage={permissions.includes('catalog.manage')}
              />
            </>
          );
        }}
      </QueryState>
    </section>
  );
}
