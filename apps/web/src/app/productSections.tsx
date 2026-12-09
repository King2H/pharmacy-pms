import type { ProductSection } from '../features/catalogue/index.js';
import { StockLevelSection } from '../features/inventory/index.js';
import { PricesSection } from '../features/pricing/index.js';

/**
 * The sections other modules add to the product page. Composed here, in the app layer, so the
 * catalogue stays upstream of pricing and inventory instead of importing them (ADR-0015).
 */
export const productSections: readonly ProductSection[] = [
  {
    anchor: 'prices-title',
    labelKey: 'prices.title',
    render: ({ productId, permissions }) => (
      <PricesSection productId={productId} canChange={permissions.includes('prices.change')} />
    ),
  },
  {
    anchor: 'stock-level-title',
    labelKey: 'stockLevel.short',
    render: ({ productId, baseUnit, permissions }) => (
      <StockLevelSection productId={productId} baseUnit={baseUnit} canManage={permissions.includes('catalog.manage')} />
    ),
  },
];
