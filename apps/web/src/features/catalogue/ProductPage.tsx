import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { ButtonLink, DetailList, PageContainer, PageHeader } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { localName, strengthOf } from './labels.js';
import { useProduct, useUnits } from './queries.js';
import { TaxCategorySection } from './TaxCategorySection.js';
import { unitName, UnitsSection } from './UnitsSection.js';

/** What a section that another module adds to the product page is given. */
export interface ProductSectionContext {
  productId: string;
  /** The product's base unit, in the reader's language, once its units are known. */
  baseUnit: string | null;
  permissions: readonly string[];
}

/**
 * A section another module (pricing, inventory, …) adds to the product page. The app layer passes
 * these in, so the catalogue does not depend on the modules that build on it (ADR-0015).
 */
export interface ProductSection {
  /** The id of the section's heading, for the in-page links. */
  anchor: string;
  /** Translation key of the in-page link. */
  labelKey: string;
  /** Who sees the section (and its link); everyone when left out. */
  visible?: (permissions: readonly string[]) => boolean;
  render: (context: ProductSectionContext) => ReactNode;
}

/** One product, as everyone sees it; catalogue managers can edit it from here. */
export function ProductPage({ sections = [] }: { sections?: readonly ProductSection[] }) {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const { permissions } = useSignedIn();
  const shown = sections.filter((section) => section.visible?.(permissions) ?? true);
  const product = useProduct(id);
  const units = useUnits(id);
  const base = units.data?.find((unit) => unit.factor === 1);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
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
                <PageHeader
                  back={{ to: '/products', label: t('products.backToList') }}
                  title={<span id="page-title">{p.brandName}</span>}
                  actions={
                    permissions.includes('catalog.manage') && (
                      <ButtonLink to={`/products/${p.id}/edit`}>{t('products.edit')}</ButtonLink>
                    )
                  }
                />
                <nav aria-label={t('products.sections')}>
                  <ul className="mt-0 mb-4 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-body">
                    <li>
                      <a href="#units-title" className={textLink}>
                        {t('units.title')}
                      </a>
                    </li>
                    <li>
                      <a href="#tax-category-title" className={textLink}>
                        {t('products.taxCategoryTitle')}
                      </a>
                    </li>
                    {shown.map((section) => (
                      <li key={section.anchor}>
                        <a href={`#${section.anchor}`} className={textLink}>
                          {t(section.labelKey)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
                <DetailList items={rows.map(([label, value]) => ({ label, value }))} />
                <UnitsSection productId={p.id} canManage={permissions.includes('catalog.manage')} />
                <TaxCategorySection productId={p.id} canManage={permissions.includes('catalog.manage')} />
                {shown.map((section) => (
                  <Fragment key={section.anchor}>
                    {section.render({
                      productId: p.id,
                      baseUnit: base ? unitName(base, i18n.language) : null,
                      permissions,
                    })}
                  </Fragment>
                ))}
              </>
            );
          }}
        </QueryState>
      </section>
    </PageContainer>
  );
}
