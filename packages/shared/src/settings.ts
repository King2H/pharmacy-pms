import { z } from 'zod';

/**
 * Typed settings (#17, Phase 1 §8.1): business rules that vary by pharmacy. Each key has a zod schema and a
 * default; a value is checked against the schema before it is stored. The organization's value applies
 * everywhere; where a key allows it, a branch may override it. With neither, the default applies.
 *
 * A key is part of stored data, so it is never renamed or reused. A schema that gets stricter needs a migration
 * that converts stored values.
 */
export interface SettingDefinition<S extends z.ZodType = z.ZodType> {
  description: string;
  schema: S;
  default: z.output<S>;
  /** Whether a branch may have its own value. */
  branchOverride: boolean;
}

function define<S extends z.ZodType>(definition: SettingDefinition<S>): SettingDefinition<S> {
  return definition;
}

export const SETTINGS = {
  'expiry.near_expiry_days': define({
    description: 'Near-expiry thresholds in days, longest first: lists, alerts and the dashboard group lots by them.',
    schema: z
      .array(z.int().min(1).max(1095))
      .min(1)
      .max(5)
      .refine((days) => days.every((d, i) => i === 0 || d < (days[i - 1] as number)), {
        message: 'List the thresholds from the longest to the shortest, without repeats',
      }),
    default: [180, 90, 30],
    branchOverride: false,
  }),
  'expiry.sale_block_days': define({
    description:
      'Lots expiring within this many days cannot be sold. Null: only expired lots are blocked (they always are).',
    schema: z.int().min(1).max(365).nullable(),
    default: null,
    branchOverride: false,
  }),
  'purchasing.bonus_dilutes_cost': define({
    description:
      'Bonus (free) quantities on a goods receipt lower the cost of the lot: paid total ÷ all units (G11). Off: the bonus is a separate lot at no cost.',
    schema: z.boolean(),
    default: true,
    branchOverride: false,
  }),
  'purchasing.cost_change_warn_percent': define({
    description:
      'A goods receipt warns when a unit cost differs from the last cost of the product at the branch by more than this percentage.',
    schema: z.int().min(1).max(1000),
    default: 20,
    branchOverride: false,
  }),
  'payables.withholding_enabled': define({
    description:
      'Withholding tax on purchases (G25, ADR-0013): a supplier payment may withhold part of what it settles for the tax authority, at the dated withholding rate and threshold (#129).',
    schema: z.boolean(),
    default: false,
    branchOverride: false,
  }),
  'pos.counter_mode': define({
    description:
      'single_step: the seller takes payment. two_step: a dispensing order is prepared, then paid at the cash desk.',
    schema: z.enum(['single_step', 'two_step']),
    default: 'single_step',
    branchOverride: true,
  }),
  'pos.allow_below_cost': define({
    description:
      'Whether a discount may take a line below what its stock cost. Off: such a discount is refused at the counter.',
    schema: z.boolean(),
    default: false,
    branchOverride: false,
  }),
  'pos.cash_rounding': define({
    description: 'Cash totals are rounded to this increment in ETB, as a separate rounding line. Null: no rounding.',
    schema: z.enum(['0.50', '1.00']).nullable(),
    default: null,
    branchOverride: true,
  }),
  'pos.held_sale_days': define({
    description:
      'Held sales older than this many days are listed for removal at the counter. They reserve nothing, so removing them changes no stock.',
    schema: z.int().min(1).max(90),
    default: 1,
    branchOverride: true,
  }),
  'pos.void_approval_above': define({
    description:
      'A void of a sale whose total is above this many birr needs a second user with pos.void to approve it. Null: no void needs approval.',
    schema: z
      .string()
      .regex(/^\d{1,12}(\.\d{1,2})?$/, 'An amount in birr, up to 2 decimals')
      .nullable(),
    default: null,
    branchOverride: true,
  }),
  'pos.late_entry_days': define({
    description:
      'How many days back a paper sale may have happened to be entered afterwards (late entry, #164). Older paper slips are handled outside the system.',
    schema: z.int().min(1).max(31),
    default: 7,
    branchOverride: true,
  }),
  'pos.receipt_width': define({
    description:
      'The width of the receipt printer, in millimetres: 58 or 80. A receipt can still be printed at the other.',
    schema: z.enum(['58', '80']),
    default: '80',
    branchOverride: true,
  }),
  'pricing.markup_cap_mode': define({
    description:
      "A selling price above its category's maximum markup over cost: warn (it is saved with a warning) or block (it is refused).",
    schema: z.enum(['warn', 'block']),
    default: 'warn',
    branchOverride: false,
  }),
  'pricing.review_cost_change_percent': define({
    description:
      "A product's prices are listed for review when a new cost differs from the cost before it by at least this percentage.",
    schema: z.int().min(1).max(1000),
    default: 5,
    branchOverride: false,
  }),
  'reports.discount_share_flag_percent': define({
    description:
      'The exceptions report flags a user whose discounts in the period are more than this percentage of their sales (#138). Null: no flag.',
    schema: z.int().min(1).max(100).nullable(),
    default: 10,
    branchOverride: false,
  }),
  'reports.slow_stock_days': define({
    description: 'The slow-moving stock report lists a product held with no sale for at least this many days (#137).',
    schema: z.int().min(1).max(1095),
    default: 90,
    branchOverride: false,
  }),
  'reports.slow_stock_sales_share': define({
    description:
      'The slow-moving stock report also lists a product whose sales in the period are less than this percentage of what is held. Null: only the days without a sale count.',
    schema: z.int().min(1).max(100).nullable(),
    default: 25,
    branchOverride: false,
  }),
  'reports.void_share_flag_percent': define({
    description:
      'The exceptions report flags a user whose voids in the period are more than this percentage of their sales (#138). Null: no flag.',
    schema: z.int().min(1).max(100).nullable(),
    default: 5,
    branchOverride: false,
  }),
  'rx.validity_days': define({
    description:
      'An ordinary prescription can be dispensed for this many days from its issue date (R3; to be confirmed by a pharmacist, #23).',
    schema: z.int().min(1).max(365),
    default: 30,
    branchOverride: false,
  }),
  'rx.controlled_validity_days': define({
    description:
      'A controlled-medicine prescription can be dispensed for this many days from its issue date (R4; to be confirmed by a pharmacist, #23).',
    schema: z.int().min(1).max(365),
    default: 7,
    branchOverride: false,
  }),
  'security.two_step_required': define({
    description:
      'Users whose roles grant administration, price or controlled-medicine permissions must use two-step sign-in (#170). Off only while it is rolled out.',
    schema: z.boolean(),
    default: false,
    branchOverride: false,
  }),
  'security.idle_lock_minutes': define({
    description:
      'A signed-in terminal locks after this many idle minutes; a PIN unlocks it. Null: it never locks (not advised).',
    schema: z.int().min(1).max(240).nullable(),
    default: 5,
    branchOverride: true,
  }),
  'shift.variance_note_threshold': define({
    description:
      'A shift closed with cash short or over by more than this many birr needs a note from whoever closes it. 0: any variance.',
    schema: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'An amount in birr, up to 2 decimals'),
    default: '0',
    branchOverride: true,
  }),
  'ui.default_language': define({
    description: 'The language of a new user and of printed documents.',
    schema: z.enum(['am', 'en']),
    default: 'am',
    branchOverride: false,
  }),
};

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS)[K]['schema']>;
export type SettingValues = { [K in SettingKey]: SettingValue<K> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

/** Checks a value against its key's schema. */
export function parseSettingValue<K extends SettingKey>(key: K, value: unknown): z.ZodSafeParseResult<SettingValue<K>> {
  // Indexing the registry with a generic key widens the schema to a union; the registry pairs them exactly.
  return (SETTINGS[key].schema as z.ZodType).safeParse(value) as z.ZodSafeParseResult<SettingValue<K>>;
}

export function defaultSettings(): SettingValues {
  return Object.fromEntries(SETTING_KEYS.map((key) => [key, SETTINGS[key].default])) as SettingValues;
}
