import type { ProductSection } from '../features/catalogue/index.js';
import { StockLevelSection, StockSection } from '../features/inventory/index.js';
import { PricesSection } from '../features/pricing/index.js';
import { ProductPurchasesSection } from '../features/purchasing/index.js';

/**
 * The sections other modules add to the product page. Composed here, in the app layer, so the
 * catalogue stays upstream of pricing, inventory and purchasing instead of importing them (ADR-0015).
 */
export const productSections: readonly ProductSection[] = [
  {
    anchor: 'prices-title',
    labelKey: 'prices.title',
    render: ({ productId, permissions }) => (
      <PricesSection
        productId={productId}
        canChange={permissions.includes('prices.change')}
        canSeeCost={permissions.includes('prices.change') || permissions.includes('costs.view')}
      />
    ),
  },
  {
    anchor: 'purchases-title',
    labelKey: 'purchaseHistory.costsShort',
    visible: (permissions) =>
      ['purchasing.manage', 'finance.manage', 'costs.view'].some((code) => permissions.includes(code)),
    render: ({ productId, baseUnit }) => <ProductPurchasesSection productId={productId} baseUnit={baseUnit} />,
  },
  {
    anchor: 'stock-title',
    labelKey: 'stock.short',
    render: ({ productId }) => <StockSection productId={productId} />,
  },
  {
    anchor: 'stock-level-title',
    labelKey: 'stockLevel.short',
    render: ({ productId, baseUnit, permissions }) => (
      <StockLevelSection productId={productId} baseUnit={baseUnit} canManage={permissions.includes('catalog.manage')} />
    ),
  },
];
