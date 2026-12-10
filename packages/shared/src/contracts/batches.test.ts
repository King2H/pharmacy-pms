import { describe, expect, it } from 'vitest';
import { BatchQuerySchema, BatchStatusChangeRequestSchema, CreateRecallRequestSchema } from './batches.js';

describe('batch contracts', () => {
  it('reads a block with or without a reference', () => {
    expect(BatchStatusChangeRequestSchema.parse({ reason: ' damaged ' })).toEqual({
      reason: 'damaged',
      reference: null,
    });
    expect(BatchStatusChangeRequestSchema.parse({ reason: 'x', reference: ' Q-12 ' })).toEqual({
      reason: 'x',
      reference: 'Q-12',
    });
    expect(BatchStatusChangeRequestSchema.safeParse({ reason: ' ' }).success).toBe(false);
  });

  it('takes batch numbers as printed, once each, with a reference', () => {
    const recall = {
      productId: '01900000-0000-7000-8000-000000000001',
      batchNos: [' am2301 ', 'AM2302'],
      reference: 'EFDA/REC/12',
      reason: 'Out of specification',
    };
    expect(CreateRecallRequestSchema.parse(recall).batchNos).toEqual(['AM2301', 'AM2302']);
    const twice = CreateRecallRequestSchema.safeParse({ ...recall, batchNos: ['AM2301', 'am2301'] });
    expect(twice.error?.issues[0]?.path).toEqual(['batchNos', 1]);
    expect(CreateRecallRequestSchema.safeParse({ ...recall, reference: '' }).success).toBe(false);
    expect(CreateRecallRequestSchema.safeParse({ ...recall, batchNos: [] }).success).toBe(false);
  });

  it('lists every status by default', () => {
    expect(BatchQuerySchema.parse({})).toEqual({ status: 'all', page: 1, pageSize: 50 });
  });
});
