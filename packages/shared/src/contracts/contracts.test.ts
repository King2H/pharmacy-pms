import { describe, expect, it } from 'vitest';
import { ClockResponseSchema, ERROR_CODES, ErrorResponseSchema, SetupRequestSchema } from '../index.js';

describe('error contract', () => {
  it('gives every code an error status and a description', () => {
    for (const [code, { status, description }] of Object.entries(ERROR_CODES)) {
      expect(code).toMatch(/^[A-Z][A-Z_]+$/);
      expect(status).toBeGreaterThanOrEqual(400);
      expect(description.length).toBeGreaterThan(10);
    }
  });

  it('describes the error envelope', () => {
    const body = { error: { code: 'NOT_FOUND', message: 'No such address', details: {}, requestId: 'abc' } };
    expect(ErrorResponseSchema.parse(body)).toEqual(body);
    expect(ErrorResponseSchema.safeParse({ code: 'NOT_FOUND' }).success).toBe(false);
  });
});

describe('clock contract', () => {
  it('accepts a reading and refuses a malformed business date', () => {
    const reading = {
      serverTime: '2026-12-07T09:00:00.000Z',
      timeZone: 'Africa/Addis_Ababa',
      businessDate: '2026-12-07',
      ethiopianDate: { year: 2019, month: 3, day: 28 },
    };
    expect(ClockResponseSchema.parse(reading)).toEqual(reading);
    expect(ClockResponseSchema.safeParse({ ...reading, businessDate: '07/12/2026' }).success).toBe(false);
  });
});

describe('setup contract', () => {
  const setup = {
    organization: { nameEn: 'Abebe Pharmacy', nameAm: 'አበበ ፋርማሲ', licenceType: 'pharmacy', taxRegime: 'turnover_tax' },
    branch: { code: 'B01', nameEn: 'Main branch', nameAm: 'ዋና ቅርንጫፍ' },
  };

  it('fills in defaults and trims names', () => {
    const parsed = SetupRequestSchema.parse({
      ...setup,
      organization: { ...setup.organization, nameEn: '  Abebe Pharmacy ' },
    });
    expect(parsed.organization).toMatchObject({ nameEn: 'Abebe Pharmacy', taxRegime: 'turnover_tax' });
    expect(parsed.branch.timeZone).toBe('Africa/Addis_Ababa');
  });

  it('needs a tax regime, a TIN for VAT, a valid branch code and a real time zone', () => {
    const issues = (value: unknown) =>
      SetupRequestSchema.safeParse(value).error?.issues.map((i) => ({ path: i.path, message: i.message }));
    const noRegime: Partial<typeof setup.organization> = { ...setup.organization };
    delete noRegime.taxRegime;
    expect(issues({ ...setup, organization: noRegime })?.[0]?.path).toEqual(['organization', 'taxRegime']);
    expect(issues({ ...setup, organization: { ...setup.organization, taxRegime: 'vat' } })).toEqual([
      { path: ['organization', 'tin'], message: 'A VAT-registered organization needs its TIN' },
    ]);
    expect(
      SetupRequestSchema.safeParse({
        ...setup,
        organization: { ...setup.organization, taxRegime: 'vat', tin: '0012345678' },
      }).success,
    ).toBe(true);
    expect(issues({ ...setup, organization: { ...setup.organization, tin: '12345' } })?.[0]?.message).toBe(
      'A TIN has 10 digits',
    );
    expect(issues({ ...setup, branch: { ...setup.branch, code: 'b1' } })?.[0]?.path).toEqual(['branch', 'code']);
    expect(issues({ ...setup, branch: { ...setup.branch, timeZone: 'Addis' } })?.[0]?.path).toEqual([
      'branch',
      'timeZone',
    ]);
    expect(issues({ ...setup, organization: { ...setup.organization, nameAm: '   ' } })?.[0]?.path).toEqual([
      'organization',
      'nameAm',
    ]);
  });
});
