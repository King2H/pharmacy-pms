import { z } from 'zod';
import { DEFAULT_TIME_ZONE, isTimeZone } from '../dates.js';
import { BRANCH_CODE_PATTERN } from '../documentNumber.js';
import { TaxRegimeSchema } from './tax.js';

const name = z.string().trim().min(1).max(120);
const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable().optional();

/** Retail outlet categories (Phase 1 R2); each will allow different product classes. */
export const LicenceTypeSchema = z.enum(['pharmacy', 'drug_store', 'rural_drug_vendor']);

export const LocationKindSchema = z
  .enum(['sellable', 'store', 'quarantine'])
  .meta({ description: 'sellable: stock can be sold from here. store: back store. quarantine: never sold.' });

export const OrganizationInputSchema = z
  .object({
    nameEn: name,
    nameAm: name,
    tin: z
      .string()
      .regex(/^\d{10}$/, 'A TIN has 10 digits')
      .nullable()
      .optional(),
    taxRegime: TaxRegimeSchema.meta({
      description: 'The tax regime from the start (#129); an administrator changes it later from a date.',
    }),
    licenceNo: optionalText(60),
    licenceType: LicenceTypeSchema,
    licenceExpiry: z.iso.date().nullable().optional(),
    phone: optionalText(40),
    address: optionalText(300),
  })
  .refine((o) => o.taxRegime !== 'vat' || Boolean(o.tin), {
    path: ['tin'],
    message: 'A VAT-registered organization needs its TIN',
  });

export const BranchInputSchema = z.object({
  code: z.string().regex(BRANCH_CODE_PATTERN, 'A branch code is 2 to 6 capital letters or digits, e.g. B01'),
  nameEn: name,
  nameAm: name,
  phone: optionalText(40),
  address: optionalText(300),
  timeZone: z.string().refine(isTimeZone, 'Not a time zone, e.g. Africa/Addis_Ababa').default(DEFAULT_TIME_ZONE),
});

/** A fresh installation: the organization and its first branch. Default locations are created with the branch. */
export const SetupRequestSchema = z.object({
  organization: OrganizationInputSchema,
  branch: BranchInputSchema,
});

/** `GET /api/v1/setup/status`: whether the installation has been set up (the web shows setup until it has). */
export const SetupStatusResponseSchema = z.object({ configured: z.boolean() }).meta({ id: 'SetupStatusResponse' });

export type LicenceType = z.infer<typeof LicenceTypeSchema>;
export type LocationKind = z.infer<typeof LocationKindSchema>;

/** `GET /locations`: the signed-in branch's stock locations, the default of each kind first. */
export const BranchLocationSchema = z
  .object({
    id: z.uuid(),
    nameEn: z.string(),
    nameAm: z.string(),
    kind: LocationKindSchema,
    isDefault: z.boolean(),
    isActive: z.boolean(),
  })
  .meta({ id: 'BranchLocation' });

export const BranchLocationListSchema = z.array(BranchLocationSchema).meta({ id: 'BranchLocationList' });
export type BranchLocationEntry = z.infer<typeof BranchLocationSchema>;
export type OrganizationInput = z.output<typeof OrganizationInputSchema>;
export type BranchInput = z.output<typeof BranchInputSchema>;
export type SetupRequest = z.output<typeof SetupRequestSchema>;
export type SetupStatusResponse = z.infer<typeof SetupStatusResponseSchema>;
