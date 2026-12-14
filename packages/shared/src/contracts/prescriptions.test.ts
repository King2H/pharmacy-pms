import { describe, expect, it } from 'vitest';
import {
  AttachmentUploadQuerySchema,
  CancelPrescriptionRequestSchema,
  isAttachmentMediaType,
  itemBalance,
  PrescriptionQuerySchema,
  PrescriptionRequestSchema,
} from './prescriptions.js';

const id = '018f0000-0000-7000-8000-000000000001';
const base = { patientId: id, prescriberId: id, issueDate: '2026-12-14', kind: 'normal' };

const problems = (body: object) => {
  const result = PrescriptionRequestSchema.safeParse(body);
  return result.success ? [] : result.error.issues.map((issue) => [issue.path.join('.'), issue.message]);
};

describe('Prescription requests', () => {
  it('reads an entry, taking empty texts as none and the serial number in capitals', () => {
    expect(
      PrescriptionRequestSchema.parse({
        ...base,
        kind: 'controlled',
        serialNumber: ' cd-0042 ',
        notes: ' ',
        items: [{ productId: id, quantity: 10, dose: ' 10 mg ', frequency: '' }],
      }),
    ).toEqual({
      ...base,
      kind: 'controlled',
      facilityId: null,
      serialNumber: 'CD-0042',
      notes: null,
      items: [
        {
          genericId: null,
          productId: id,
          dose: '10 mg',
          frequency: null,
          duration: null,
          routeId: null,
          quantity: 10,
          refills: 0,
          instructions: null,
        },
      ],
    });
    expect(
      PrescriptionRequestSchema.parse({ ...base, serialNumber: '', items: [{ genericId: id, quantity: 1 }] }),
    ).toMatchObject({ serialNumber: null });
  });

  it('needs a generic or a product on each item, and at least one item', () => {
    expect(problems({ ...base, items: [] })).toEqual([['items', expect.any(String)]]);
    expect(problems({ ...base, items: [{ quantity: 1 }] })).toEqual([
      ['items.0.genericId', 'Choose a generic or a product'],
    ]);
    expect(problems({ ...base, items: [{ genericId: id, productId: id, quantity: 1 }] })).toHaveLength(1);
    expect(problems({ ...base, items: [{ genericId: id, quantity: 0 }] })).toHaveLength(1);
    expect(problems({ ...base, items: [{ genericId: id, quantity: 1, refills: 13 }] })).toHaveLength(1);
    expect(problems({ ...base, issueDate: '14/12/2026', items: [{ genericId: id, quantity: 1 }] })).toEqual([
      ['issueDate', 'Write the date as YYYY-MM-DD'],
    ]);
  });

  it('keeps the special form serial number and no refills to controlled prescriptions (R4)', () => {
    const items = [{ genericId: id, quantity: 1, refills: 2 }];
    expect(problems({ ...base, kind: 'controlled', items })).toEqual([
      ['serialNumber', 'A controlled prescription needs the serial number of its form'],
      ['items.0.refills', 'A controlled prescription allows no refills'],
    ]);
    expect(problems({ ...base, serialNumber: 'CD-1', items })).toEqual([
      ['serialNumber', 'Only a controlled prescription has one'],
    ]);
    expect(
      problems({ ...base, kind: 'controlled', serialNumber: 'CD-1', items: [{ genericId: id, quantity: 1 }] }),
    ).toEqual([]);
  });

  it('reads the register query, a cancellation and an upload', () => {
    expect(PrescriptionQuerySchema.parse({})).toEqual({ state: 'all', page: 1, pageSize: 50 });
    expect(PrescriptionQuerySchema.parse({ state: 'active', kind: 'controlled', page: '2' })).toMatchObject({
      state: 'active',
      kind: 'controlled',
      page: 2,
    });
    expect(PrescriptionQuerySchema.safeParse({ state: 'filled' }).success).toBe(false);
    expect(CancelPrescriptionRequestSchema.parse({ reason: ' Wrong patient ' })).toEqual({ reason: 'Wrong patient' });
    expect(CancelPrescriptionRequestSchema.safeParse({ reason: ' ' }).success).toBe(false);
    expect(AttachmentUploadQuerySchema.parse({ fileName: ' rx.jpg ' })).toEqual({ fileName: 'rx.jpg' });
  });
});

describe('Prescription helpers', () => {
  it('works out what may still be given of an item over every fill', () => {
    expect(itemBalance({ quantity: 20, refills: 0, dispensedQuantity: 0 })).toBe(20);
    expect(itemBalance({ quantity: 20, refills: 2, dispensedQuantity: 25 })).toBe(35);
    expect(itemBalance({ quantity: 20, refills: 0, dispensedQuantity: 20 })).toBe(0);
    expect(itemBalance({ quantity: 20, refills: 0, dispensedQuantity: 30 })).toBe(0);
  });

  it('knows the files a prescription may have', () => {
    expect(isAttachmentMediaType('image/jpeg')).toBe(true);
    expect(isAttachmentMediaType('application/pdf')).toBe(true);
    expect(isAttachmentMediaType('image/gif')).toBe(false);
  });
});
