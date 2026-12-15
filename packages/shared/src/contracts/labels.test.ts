import { describe, expect, it } from 'vitest';
import { DispensingLabelPrintRequestSchema, frequencyText } from './labels.js';

describe('dispensing labels (#115)', () => {
  it('explains the usual frequency abbreviations in English and Amharic, however they are written', () => {
    expect(frequencyText('TID')).toEqual({ en: 'three times a day', am: 'በቀን ሦስት ጊዜ' });
    expect(frequencyText('t.i.d.')).toEqual(frequencyText('TDS'));
    expect(frequencyText('bd')).toEqual({ en: 'twice a day', am: 'በቀን ሁለት ጊዜ' });
    expect(frequencyText('OD')).toEqual({ en: 'once a day', am: 'በቀን አንድ ጊዜ' });
    expect(frequencyText('q.i.d')).toEqual({ en: 'four times a day', am: 'በቀን አራት ጊዜ' });
    expect(frequencyText('PRN')).toEqual({ en: 'when needed', am: 'ሲያስፈልግ' });
    expect(frequencyText('q8h')).toEqual({ en: 'every 8 hours', am: 'በየ8 ሰዓቱ' });
    expect(frequencyText('Q 12 HRS')).toEqual({ en: 'every 12 hours', am: 'በየ12 ሰዓቱ' });
    expect(frequencyText('1x3')).toEqual(frequencyText('TID'));
    expect(frequencyText('1/2 × 2')).toEqual(frequencyText('BID'));
  });

  it('leaves anything else as the prescriber wrote it', () => {
    expect(frequencyText(null)).toBeNull();
    expect(frequencyText('')).toBeNull();
    expect(frequencyText('as directed')).toBeNull();
    expect(frequencyText('Q30H')).toBeNull();
    expect(frequencyText('Q0H')).toBeNull();
    expect(frequencyText('1x9')).toBeNull();
  });

  it('prints each chosen line once', () => {
    expect(DispensingLabelPrintRequestSchema.parse({ lineNos: [2, 1] })).toEqual({ lineNos: [2, 1] });
    expect(DispensingLabelPrintRequestSchema.safeParse({ lineNos: [] }).success).toBe(false);
    expect(DispensingLabelPrintRequestSchema.safeParse({ lineNos: [1, 1] }).success).toBe(false);
  });
});
