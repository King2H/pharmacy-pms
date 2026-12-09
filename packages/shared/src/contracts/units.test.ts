import { describe, expect, it } from 'vitest';
import { AddBarcodeRequestSchema, CreateProductUnitRequestSchema, UpdateProductUnitRequestSchema } from './units.js';

describe('unit contracts', () => {
  it('default the flags, take an empty Amharic name as none, and need a whole factor of at least 1', () => {
    expect(CreateProductUnitRequestSchema.parse({ nameEn: ' Box ', nameAm: '', factor: 100 })).toEqual({
      nameEn: 'Box',
      nameAm: null,
      factor: 100,
      isSellable: true,
      isPurchasable: true,
    });
    expect(CreateProductUnitRequestSchema.parse({ nameEn: 'Box', nameAm: 'ሣጥን', factor: 1 }).nameAm).toBe('ሣጥን');
    expect(CreateProductUnitRequestSchema.safeParse({ nameEn: 'Box', factor: 0 }).success).toBe(false);
    expect(CreateProductUnitRequestSchema.safeParse({ nameEn: 'Box', factor: 2.5 }).success).toBe(false);
  });

  it('never take a factor on update, and need a change', () => {
    expect(UpdateProductUnitRequestSchema.parse({ factor: 5, isActive: false })).toEqual({ isActive: false });
    expect(UpdateProductUnitRequestSchema.safeParse({}).success).toBe(false);
  });

  it('take a checked barcode or a request to generate one', () => {
    expect(AddBarcodeRequestSchema.parse({ barcode: ' 4006381333931 ' })).toEqual({ barcode: '4006381333931' });
    expect(AddBarcodeRequestSchema.parse({ generate: true })).toEqual({ generate: true });
    expect(AddBarcodeRequestSchema.safeParse({ barcode: '4006381333932' }).success).toBe(false);
    expect(AddBarcodeRequestSchema.safeParse({}).success).toBe(false);
  });
});
