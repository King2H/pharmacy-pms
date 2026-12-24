import { describe, expect, it } from 'vitest';
import { CreateBatchCorrectionRequestSchema } from './batchCorrections.js';

const lotId = '01900000-0000-7000-8000-000000000001';

const paths = (body: unknown) =>
  CreateBatchCorrectionRequestSchema.safeParse(body).error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('batch correction contracts', () => {
  it('reads the batch number and expiry as printed on the pack', () => {
    expect(
      CreateBatchCorrectionRequestSchema.parse({
        lotId,
        batchNo: ' am-2301 ',
        expiry: '03/2028',
        reason: ' Expiry typed from the invoice ',
      }),
    ).toEqual({
      lotId,
      batchNo: 'AM-2301',
      expiry: { date: '2028-03-31', precision: 'month' },
      reason: 'Expiry typed from the invoice',
    });
  });

  it('refuses an expiry that is not a date or a month, a bad batch number, no reason, and unknown fields', () => {
    expect(paths({ lotId, batchNo: 'AM 2301!', expiry: 'soon', reason: '' })).toEqual(['batchNo', 'expiry', 'reason']);
    expect(paths({ lotId, batchNo: 'AM2301', expiry: '2028-03-31', reason: 'Mistyped', cost: '1' })).toEqual(['']);
  });
});
