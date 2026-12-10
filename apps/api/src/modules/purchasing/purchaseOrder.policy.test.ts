import { describe, expect, it } from 'vitest';
import {
  assertCan,
  canDo,
  inPurchaseUnits,
  lineTotal,
  orderTotal,
  suggestedBaseQuantity,
} from './purchaseOrder.policy.js';

describe('purchase order lifecycle', () => {
  it('lets only a draft change or be sent, cancels draft and sent orders, closes partly received ones', () => {
    expect(canDo('edit', 'draft')).toBe(true);
    expect(canDo('edit', 'sent')).toBe(false);
    expect(canDo('send', 'draft')).toBe(true);
    expect(canDo('cancel', 'sent')).toBe(true);
    expect(canDo('cancel', 'partially_received')).toBe(false);
    expect(canDo('close', 'partially_received')).toBe(true);
    expect(canDo('close', 'sent')).toBe(false);
    expect(() => assertCan('send', 'partially_received')).toThrow('A partially received purchase order cannot be sent');
  });
});

describe('order amounts', () => {
  it('rounds each line to 2 places and leaves lines without a cost out of the total', () => {
    expect(lineTotal(3, '0.3333')?.toFixed(2)).toBe('1.00');
    expect(lineTotal(3, null)).toBeNull();
    expect(
      orderTotal([
        { quantity: 2, estUnitCost: '10.005' },
        { quantity: 1, estUnitCost: null },
      ]).toFixed(2),
    ).toBe('20.01');
  });
});

describe('reorder suggestion', () => {
  it('orders the reorder quantity, or up to twice the level, when the position is at or below the level', () => {
    expect(suggestedBaseQuantity({ onHand: 20, onOrder: 0, reorderLevel: 50, reorderQty: null })).toBe(80);
    expect(suggestedBaseQuantity({ onHand: 50, onOrder: 0, reorderLevel: 50, reorderQty: 120 })).toBe(120);
    expect(suggestedBaseQuantity({ onHand: 20, onOrder: 30, reorderLevel: 50, reorderQty: null })).toBe(50);
    expect(suggestedBaseQuantity({ onHand: 20, onOrder: 31, reorderLevel: 50, reorderQty: null })).toBeNull();
    expect(suggestedBaseQuantity({ onHand: 0, onOrder: 0, reorderLevel: 0, reorderQty: 10 })).toBeNull();
  });

  it('rounds up to whole purchase units, at least one', () => {
    expect(inPurchaseUnits(80, 100)).toBe(1);
    expect(inPurchaseUnits(250, 100)).toBe(3);
    expect(inPurchaseUnits(200, 100)).toBe(2);
    expect(inPurchaseUnits(0, 10)).toBe(1);
  });
});
