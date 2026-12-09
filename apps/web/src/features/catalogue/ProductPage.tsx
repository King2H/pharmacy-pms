import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/queries.js';
import { localName, strengthOf } from './labels.js';
import { useProduct } from './queries.js';
import { UnitsSection } from './UnitsSection.js';

/** One product, as everyone sees it; catalogue managers can edit it from here. */
export function ProductPage() {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const { permissions } = useSignedIn();
  const product = useProduct(id);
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
              <dl className="details">
                {rows.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <UnitsSection productId={p.id} canManage={permissions.includes('catalog.manage')} />
            </>
          );
        }}
      </QueryState>
    </section>
  );
}
