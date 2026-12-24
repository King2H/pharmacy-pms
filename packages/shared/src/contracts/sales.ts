import { z } from 'zod';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { ApprovalInputSchema } from './access.js';
import { PIN_PATTERN, UsernameSchema } from './auth.js';
import { AllergyCheckInputSchema, AllergyCheckSchema } from './patients.js';
import { PRESCRIPTION_KINDS } from './prescriptions.js';
import { PAYMENT_METHOD_KINDS } from './paymentMethods.js';
import { PRODUCT_CLASSES, TAX_CATEGORIES } from './products.js';

/**
 * Completing a counter sale (#87, FR-POS-2, FR-POS-3, FR-POS-6, FR-BAT-3, Phase 1 §5.2). One request, one
 * transaction: lines in any sellable unit at the price in force, stock taken by FEFO (or from a chosen lot, G5),
 * paid in full across one or more methods, in the seller's open shift. A sale is never changed afterwards. The same
 * `idempotencyKey` sent again returns the sale it made; with another body it is refused. Needs pos.sell.
 */

const positiveAmount = z
  .string()
  .trim()
  .regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places')
  .refine((value) => !AMOUNT_PATTERN.test(value) || Money.of(value).isPositive(), 'More than zero');

const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

/**
 * A discount (#89, FR-POS-4): a percent of the price or an amount in birr off it. Above the seller's limit (their
 * roles' `discountLimitPercent`) a second user approves it; a discount that takes a line below its cost is refused
 * unless `pos.allow_below_cost` is on.
 */
export const DiscountSchema = z
  .union([
    z.strictObject({
      percent: z
        .string()
        .trim()
        .regex(PERCENT_PATTERN, 'A percentage such as 5 or 12.5')
        .refine((value) => {
          if (!PERCENT_PATTERN.test(value)) return true;
          const percent = Money.of(value);
          return percent.isPositive() && !percent.greaterThan(Money.of('100'));
        }, 'More than 0 and at most 100'),
    }),
    z.strictObject({ amount: positiveAmount }),
  ])
  .meta({ id: 'Discount', description: 'A percent of the price, or an amount in birr off it.' });

export const SaleLineRequestSchema = z.object({
  unitId: z.uuid().meta({ description: 'The sellable unit (tablet, strip, box…) sold.' }),
  quantity: z.number().int().min(1).max(100000).meta({ description: 'How many of the unit.' }),
  lot: z
    .object({
      lotId: z.uuid(),
      locationId: z.uuid(),
      reason: z.string().trim().max(200).default(''),
    })
    .optional()
    .meta({
      description:
        'Take this lot first instead of the one FEFO picks (the opened strip, the pack in hand). Another lot than ' +
        "FEFO's needs inventory.fefo_override and a reason.",
    }),
  discount: DiscountSchema.optional().meta({ description: "The line's own discount, off quantity × price." }),
  prescriptionItemId: z
    .uuid()
    .nullish()
    .transform((value) => value ?? null)
    .meta({
      description:
        "The item of the sale's prescription this line dispenses (#112): required for a prescription or controlled " +
        'medicine (PRESCRIPTION_REQUIRED without it), the medicine prescribed (its product, or a brand of its ' +
        "generic), and at most the item's balance in base units (PRESCRIPTION_BALANCE_EXCEEDED).",
    }),
});

export const SalePaymentRequestSchema = z.object({
  methodId: z.uuid(),
  amount: positiveAmount.meta({ description: 'What this method pays of the total.' }),
  reference: z
    .string()
    .trim()
    .max(80)
    .nullish()
    .transform((value) => value || null)
    .meta({ description: 'The transaction id, where the method requires one; never one already used (#122).' }),
  payer: z
    .string()
    .trim()
    .max(60)
    .nullish()
    .transform((value) => value || null)
    .meta({ description: 'Who paid by this method, a name or a phone number (#122); not with cash or credit.' }),
  tendered: positiveAmount
    .nullish()
    .transform((value) => value ?? null)
    .meta({ description: 'Cash only: what the customer handed over; the change is worked out from it.' }),
});

/**
 * A pharmacist's credentials typed at the counter to verify a prescription (#112): like an approval, without a
 * reason, since what is verified is the sale.
 */
export const VerificationInputSchema = z
  .object({
    username: UsernameSchema,
    pin: z.string().regex(PIN_PATTERN, 'A PIN is 4 to 8 digits').optional(),
    password: z.string().min(1).max(128).optional(),
  })
  .refine((a) => (a.pin === undefined) !== (a.password === undefined), {
    path: ['pin'],
    message: 'Give the PIN or the password, not both',
  })
  .meta({ id: 'VerificationInput' });

/**
 * A line names an item of the prescription its sale (or dispensing order, #113) dispenses, so it needs one; and a
 * prescription named is dispensed from by a line.
 */
export function checkPrescriptionLinks(
  request: { prescriptionId: string | null; lines: readonly { prescriptionItemId: string | null }[] },
  context: z.RefinementCtx,
): void {
  request.lines.forEach((line, index) => {
    if (line.prescriptionItemId !== null && request.prescriptionId === null) {
      context.addIssue({
        code: 'custom',
        path: ['lines', index, 'prescriptionItemId'],
        message: 'Choose the prescription first',
      });
    }
  });
  if (request.prescriptionId !== null && request.lines.every((line) => line.prescriptionItemId === null)) {
    context.addIssue({ code: 'custom', path: ['prescriptionId'], message: 'No line is dispensed from it' });
  }
}

/** The payments of a sale: each method once. */
export const SalePaymentsSchema = z
  .array(SalePaymentRequestSchema)
  .min(1)
  .max(10)
  .refine(
    (payments) => new Set(payments.map((payment) => payment.methodId)).size === payments.length,
    'Each method once',
  );

export const CompleteSaleRequestSchema = z
  .object({
    idempotencyKey: z.uuid().meta({
      description: 'Made by the counter once per sale; sending the sale again with it returns the same sale.',
    }),
    lines: z.array(SaleLineRequestSchema).min(1).max(100),
    payments: SalePaymentsSchema,
    discount: DiscountSchema.optional().meta({
      description: "A discount off the whole sale, after the lines' own: spread over the lines in proportion to them.",
    }),
    approval: ApprovalInputSchema.optional().meta({
      description:
        "A second user's approval of a discount above the seller's limit (APPROVAL_REQUIRED without it). Not part " +
        'of the request the idempotency key stands for.',
    }),
    referenceApproval: ApprovalInputSchema.optional().meta({
      description:
        'A user with payments.reuse_reference approving a payment reference already used (PAYMENT_REFERENCE_USED without it).',
    }),
    customerId: z
      .uuid()
      .nullish()
      .transform((value) => value ?? null)
      .meta({
        description:
          'The active credit customer the sale is made to (#93): required with the credit method, whose amount must ' +
          'stay within what the customer may still owe (CREDIT_LIMIT_EXCEEDED).',
      }),
    prescriptionId: z
      .uuid()
      .nullish()
      .transform((value) => value ?? null)
      .meta({
        description:
          'The prescription the sale dispenses (#112, FR-RX-4): open or partly dispensed (PRESCRIPTION_STATUS ' +
          'otherwise), with at least one line naming one of its items. A controlled-medicine line needs a ' +
          'controlled prescription whose prescriber has a licence number and whose patient has an ID document (R4, ' +
          'CONTROLLED_DETAILS_MISSING).',
      }),
    verification: VerificationInputSchema.optional().meta({
      description:
        'A pharmacist verifies a sale that dispenses a prescription: the seller, when their qualification grants ' +
        'rx.dispense (and rx.controlled for a controlled line), or a second user who types their credentials here ' +
        '(VERIFICATION_REQUIRED without them). Not part of the request the idempotency key stands for.',
    }),
    allergyCheck: AllergyCheckInputSchema.optional().meta({
      description:
        "The pharmacist's acknowledgement of the patient's allergy record, with an override where a warning is " +
        'raised (#160; ALLERGY_CHECK_REQUIRED without it). Not part of the request the idempotency key stands for.',
    }),
  })
  .superRefine(checkPrescriptionLinks);

/** What a paper slip adds to a sale entered afterwards (#164, CA-18). */
export const LateEntrySchema = z.strictObject({
  occurredAt: z.iso.datetime({ offset: true }).meta({
    description:
      'When the paper sale really happened: not in the future, and at most `pos.late_entry_days` days back ' +
      '(LATE_ENTRY_TIME). The sale is dated on that day, or on the first open day after it when that day is closed.',
  }),
  paperSlip: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .meta({
      description:
        'The number written on the paper slip. A slip is entered once per branch, compared without case or spacing ' +
        '(PAPER_SLIP_ENTERED).',
    }),
});

const saleFields = CompleteSaleRequestSchema.shape;

/**
 * `POST /sales/late-entries` (#164, CA-18, Phase 1 G28): a paper sale made while the server was down, entered
 * afterwards with its real time. It is completed like any sale in the enterer's open shift, whose drawer takes the
 * slip's cash, and is flagged as a late entry everywhere. It never dispenses a prescription. Needs sales.late_entry.
 */
export const LateEntrySaleRequestSchema = z
  // Strict: a prescription, a verification or an allergy check sent with a late entry is refused, not dropped.
  .strictObject({
    idempotencyKey: saleFields.idempotencyKey,
    lines: z
      .array(
        SaleLineRequestSchema.refine((line) => line.prescriptionItemId === null, {
          path: ['prescriptionItemId'],
          message: 'A late entry dispenses no prescription',
        }),
      )
      .min(1)
      .max(100),
    payments: saleFields.payments,
    discount: saleFields.discount,
    approval: saleFields.approval,
    referenceApproval: saleFields.referenceApproval,
    customerId: saleFields.customerId,
    lateEntry: LateEntrySchema,
  })
  .transform((request) => ({ ...request, prescriptionId: null }));

const unitCost = z.string().nullable().meta({ description: 'Cost of one base unit; null without costs.view.' });

export const SaleLineLotSchema = z.object({
  lotId: z.uuid(),
  batchNo: z.string(),
  expiryDate: z.iso.date(),
  locationId: z.uuid(),
  quantity: z.number().int().meta({ description: 'Base units taken from the lot at the location.' }),
  unitCost,
});

export const SaleLineSchema = z.object({
  lineNo: z.number().int(),
  product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
  unit: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string().nullable(), factor: z.number().int() }),
  quantity: z.number().int(),
  baseQuantity: z.number().int(),
  unitPrice: z.string().meta({ description: 'Price of one of the unit, tax included.' }),
  taxCategory: z.enum(TAX_CATEGORIES),
  taxRate: z.string().meta({ description: 'Percent.' }),
  taxAmount: z.string().meta({ description: 'Tax included in the line total.' }),
  discount: z.string().meta({ description: "The line's own discount." }),
  saleDiscount: z.string().meta({ description: "The line's share of the sale discount." }),
  lineTotal: z.string().meta({ description: 'Quantity × unit price, less both discounts.' }),
  fefoOverrideReason: z.string().nullable(),
  returned: z.number().int().meta({ description: 'How many of the unit returns took back so far.' }),
  lots: z.array(SaleLineLotSchema),
  prescriptionItem: z
    .object({ id: z.uuid(), lineNo: z.number().int() })
    .nullable()
    .meta({ description: 'The prescription item the line dispensed (#112), if any.' }),
});

export const SalePaymentSchema = z.object({
  method: z.object({
    id: z.uuid(),
    code: z.string(),
    nameEn: z.string(),
    nameAm: z.string().nullable(),
    kind: z.enum(PAYMENT_METHOD_KINDS),
  }),
  amount: z.string(),
  reference: z.string().nullable(),
  payer: z.string().nullable(),
  tendered: z.string().nullable(),
  change: z.string().nullable(),
});

export const SaleSchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-SAL-2026-000001' }),
    businessDate: z.iso.date(),
    shiftId: z.uuid(),
    soldBy: z.object({ id: z.uuid(), name: z.string() }),
    createdAt: z.iso.datetime({ offset: true }),
    discountTotal: z.string().meta({ description: 'All the discounts, added up.' }),
    subtotal: z.string().meta({ description: 'The line totals added up: after discounts, tax included.' }),
    taxTotal: z.string(),
    rounding: z.string(),
    total: z.string(),
    change: z.string().meta({ description: 'Cash handed back.' }),
    lines: z.array(SaleLineSchema),
    payments: z.array(SalePaymentSchema),
    customer: z
      .object({ id: z.uuid(), code: z.string(), name: z.string() })
      .nullable()
      .meta({ description: 'The credit customer the sale was made to (#93), if any.' }),
    dispensing: z
      .object({
        prescription: z.object({
          id: z.uuid(),
          number: z.string(),
          kind: z.enum(PRESCRIPTION_KINDS),
          serialNumber: z.string().nullable(),
        }),
        patient: z.object({ id: z.uuid(), code: z.string(), fullName: z.string() }),
        prescriber: z.object({ id: z.uuid(), fullName: z.string(), licenceNumber: z.string().nullable() }),
        verifiedBy: z.object({ id: z.uuid(), name: z.string() }),
        allergyCheck: AllergyCheckSchema.nullable().meta({
          description:
            'What the pharmacist acknowledged of the allergy record (#160), at the counter or on the dispensing ' +
            'order the sale paid; null for a sale made before allergy checks.',
        }),
      })
      .nullable()
      .meta({ description: 'The prescription the sale dispensed and the pharmacist who verified it (#112).' }),
    lateEntry: z
      .object({
        occurredAt: z.iso.datetime({ offset: true }),
        paperSlip: z.string(),
      })
      .nullable()
      .meta({
        description:
          'A paper sale entered afterwards (#164): when it really happened and its slip. `createdAt` and `soldBy` ' +
          'are its entry and who entered it.',
      }),
    voided: z
      .object({
        number: z.string().meta({ description: 'B01-VOD-2026-000001' }),
        reason: z.string(),
        voidedAt: z.iso.datetime({ offset: true }),
        voidedBy: z.object({ id: z.uuid(), name: z.string() }),
      })
      .nullable()
      .meta({ description: 'The void that reversed the whole sale (#92), if any.' }),
    returns: z
      .array(
        z.object({
          id: z.uuid(),
          number: z.string(),
          createdAt: z.iso.datetime({ offset: true }),
          total: z.string(),
        }),
      )
      .meta({ description: 'Its returns, oldest first.' }),
  })
  .meta({ id: 'Sale' });

/**
 * `POST /sales/{id}/void` (#92, FR-POS-8): reverses the whole sale while the shift it was made in is open. Every lot
 * goes back where it came from at its cost, and the payments are reversed (the cash out of that shift's drawer). A
 * sale above `pos.void_approval_above` needs a second user with pos.void to approve. Needs pos.void.
 */
export const VoidSaleRequestSchema = z.object({
  reason: z.string().trim().min(3).max(200),
  approval: ApprovalInputSchema.optional().meta({
    description: 'A second user with pos.void, when the setting asks for one (APPROVAL_REQUIRED without it).',
  }),
});

/**
 * `POST /sale-returns` (#92, FR-POS-8, Phase 1 §5.8, ADR-0007 §4): takes back part or all of a sale, at most what was
 * sold of each line less what earlier returns took, refunded by one method in the returner's open shift at each
 * line's share of what it was sold for. Stock goes to Quarantine; `restock` puts sealed, in-date packs back where
 * they were sold from, and needs a pharmacist (rx.dispense). Sent again with the same key, it returns the same
 * return. Needs pos.return.
 */
export const SaleReturnRequestSchema = z.object({
  idempotencyKey: z.uuid(),
  saleId: z.uuid(),
  reason: z.string().trim().min(3).max(200),
  refund: z.object({
    methodId: z.uuid(),
    reference: z
      .string()
      .trim()
      .max(80)
      .nullish()
      .transform((value) => value || null)
      .meta({ description: 'The transaction id, where the method requires one; never one already used (#122).' }),
  }),
  referenceApproval: ApprovalInputSchema.optional().meta({
    description:
      'A user with payments.reuse_reference approving a payment reference already used (PAYMENT_REFERENCE_USED without it).',
  }),
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1).meta({ description: "The sale line's number." }),
        quantity: z.number().int().min(1).max(100000).meta({ description: 'How many of the unit it was sold in.' }),
        restock: z.boolean().default(false).meta({ description: 'Sealed and in date: back to sellable stock.' }),
      }),
    )
    .min(1)
    .max(100)
    .refine((lines) => new Set(lines.map((line) => line.lineNo)).size === lines.length, 'Each line once'),
});

export const SaleReturnSchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-SRT-2026-000001' }),
    sale: z.object({ id: z.uuid(), number: z.string() }),
    businessDate: z.iso.date(),
    shiftId: z.uuid(),
    returnedBy: z.object({ id: z.uuid(), name: z.string() }),
    createdAt: z.iso.datetime({ offset: true }),
    reason: z.string(),
    refund: z.object({
      method: z.object({
        id: z.uuid(),
        code: z.string(),
        nameEn: z.string(),
        nameAm: z.string().nullable(),
        kind: z.enum(PAYMENT_METHOD_KINDS),
      }),
      reference: z.string().nullable(),
    }),
    subtotal: z.string().meta({ description: "The lines' shares of what they were sold for." }),
    taxTotal: z.string(),
    rounding: z.string().meta({ description: "The sale's cash rounding, given back once nothing of it is left." }),
    total: z.string().meta({ description: 'Refunded.' }),
    lines: z.array(
      z.object({
        lineNo: z.number().int().meta({ description: "The sale line's number." }),
        product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
        unit: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string().nullable(), factor: z.number().int() }),
        quantity: z.number().int(),
        baseQuantity: z.number().int(),
        amount: z.string(),
        taxAmount: z.string(),
        disposition: z.enum(['quarantine', 'restock']),
        lots: z.array(SaleLineLotSchema),
      }),
    ),
  })
  .meta({ id: 'SaleReturn' });

/** `GET /sales/by-number/{number}`: a sale found by its number, as typed or scanned from its receipt's barcode. */
export const SaleNumberParamsSchema = z.object({
  number: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .transform((value) => value.toUpperCase()),
});

export const RECEIPT_WIDTHS = ['58', '80'] as const;
export const RECEIPT_LANGUAGES = ['am', 'en'] as const;

/**
 * `GET /sales/{id}/receipt` (#90, FR-POS-7): what the receipt prints. The sale (without costs), the pharmacy and branch
 * as the letterhead names them, and how the receipt was issued: `internal` (V1, "not a tax receipt") or, once an
 * adapter is active, fiscal with its registration number and QR code (ADR-0006, ADR-0013). `prints` is how many times
 * it was printed: printing it again makes a COPY.
 */
export const ReceiptSchema = z
  .object({
    sale: SaleSchema,
    pharmacy: z.object({
      nameEn: z.string(),
      nameAm: z.string(),
      tin: z.string().nullable(),
      licenceNo: z.string().nullable(),
      vatRegistered: z.boolean(),
    }),
    branch: z.object({
      nameEn: z.string(),
      nameAm: z.string(),
      address: z.string().nullable(),
      phone: z.string().nullable(),
    }),
    issuer: z.enum(['internal']).meta({ description: 'internal: printed by the pharmacy, not a tax receipt.' }),
    fiscalNumber: z.string().nullable(),
    fiscalQr: z.string().nullable(),
    issuedAt: z.iso.datetime({ offset: true }),
    prints: z.number().int().meta({ description: 'Times printed so far; the next print is a COPY if it is not 0.' }),
    width: z.enum(RECEIPT_WIDTHS).meta({ description: "The branch's receipt printer width (pos.receipt_width)." }),
    language: z
      .enum(RECEIPT_LANGUAGES)
      .meta({ description: 'The language of printed documents (ui.default_language).' }),
  })
  .meta({ id: 'Receipt' });

/** `POST /sales/{id}/receipt/prints`: records a print before the browser prints it. */
export const ReceiptPrintRequestSchema = z.object({
  width: z.enum(RECEIPT_WIDTHS),
  language: z.enum(RECEIPT_LANGUAGES),
});

export const ReceiptPrintSchema = z
  .object({
    printNo: z.number().int().meta({ description: 'Counted from 1: the first print is the original.' }),
    copy: z.boolean().meta({ description: 'Whether this print is a COPY: every print after the first.' }),
  })
  .meta({ id: 'ReceiptPrint' });

/** `GET /counter/settings`: what the counter needs to show the same total the sale will record. */
export const CounterSettingsSchema = z
  .object({
    cashRounding: z
      .enum(['0.50', '1.00'])
      .nullable()
      .meta({ description: 'Cash totals round to this increment (pos.cash_rounding); null: no rounding.' }),
    counterMode: z.enum(['single_step', 'two_step']).meta({
      description:
        'pos.counter_mode at the branch: two_step prepares dispensing orders (#113), paid at the cash desk; a sale ' +
        'that dispenses a prescription is then refused at the counter (COUNTER_MODE).',
    }),
    discountLimitPercent: z.string().nullable().meta({
      description:
        "The share of a line's price the signed-in seller may take off without approval, in percent; null: no limit.",
    }),
  })
  .meta({ id: 'CounterSettings' });

/**
 * `GET /counter/products/{id}`: a product as the counter sells it now: its sellable units at their prices, the
 * base units a sale could take, and the expiry of the lot FEFO would take first (#88).
 */
export const CounterProductSchema = z
  .object({
    id: z.uuid(),
    internalCode: z.string(),
    brandName: z.string(),
    productClass: z
      .enum(PRODUCT_CLASSES)
      .meta({ description: 'rx and controlled are sold only by dispensing a prescription item (#112).' }),
    genericId: z.uuid().nullable().meta({
      description: 'The generic it is a brand of: a prescription item naming the generic may be given with it.',
    }),
    sellable: z.number().int().meta({ description: 'Base units a sale could take now.' }),
    nearestExpiry: z.iso.date().nullable(),
    units: z.array(
      z.object({
        id: z.uuid(),
        nameEn: z.string(),
        nameAm: z.string().nullable(),
        factor: z.number().int(),
        price: z.string().meta({ description: 'Price of one, tax included.' }),
      }),
    ),
  })
  .meta({ id: 'CounterProduct' });

/**
 * Held sales (#91, FR-POS-5). A sale being rung up is held to be recalled later at the same branch by anyone who may
 * sell: a draft with no number that reserves no stock and fixes no price. Recalling it removes it and gives its lines
 * back to the counter, which reads stock and prices again; payments are taken when it is completed. Held sales older
 * than `pos.held_sale_days` are listed as stale, for removal.
 */
export const HoldSaleRequestSchema = z.object({
  note: z
    .string()
    .trim()
    .max(80)
    .default('')
    .meta({ description: 'Whatever tells it apart at the counter ("the man in the blue cap"); may be empty.' }),
  lines: z
    .array(
      z.object({
        unitId: z.uuid(),
        quantity: z.number().int().min(1).max(100000),
        discount: DiscountSchema.optional(),
      }),
    )
    .min(1)
    .max(100),
  discount: DiscountSchema.optional().meta({ description: "The sale's own discount." }),
});

export const HeldSaleSchema = z
  .object({
    id: z.uuid(),
    note: z.string(),
    heldBy: z.object({ id: z.uuid(), name: z.string() }),
    heldAt: z.iso.datetime({ offset: true }),
    stale: z.boolean().meta({ description: 'Held longer than pos.held_sale_days: listed for removal.' }),
    discount: DiscountSchema.nullable(),
    lines: z.array(
      z.object({
        lineNo: z.number().int(),
        product: z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() }),
        unit: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string().nullable() }),
        quantity: z.number().int(),
        discount: DiscountSchema.nullable(),
      }),
    ),
  })
  .meta({ id: 'HeldSale' });

/** `GET /held-sales`: the branch's held sales, newest first, found by search, a page at a time. */
export const HeldSaleQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in part of the note, the name of who held it or a product.' }),
  stale: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .meta({ description: 'true: only the stale ones; false: only the others.' }),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const HeldSaleListSchema = z
  .object({
    heldSales: z.array(HeldSaleSchema),
    total: z.number().int().meta({ description: 'Held sales found, on every page.' }),
    stale: z.number().int().meta({ description: "The branch's stale held sales, whatever the search." }),
    staleAfterDays: z.number().int().meta({ description: 'pos.held_sale_days.' }),
  })
  .meta({ id: 'HeldSaleList' });

/** `POST /held-sales/remove-stale`: removes the branch's stale held sales. */
export const StaleHeldSalesRemovedSchema = z
  .object({ removed: z.number().int() })
  .meta({ id: 'StaleHeldSalesRemoved' });

export type SaleLineRequest = z.input<typeof SaleLineRequestSchema>;
export type SalePaymentRequest = z.input<typeof SalePaymentRequestSchema>;
export type CompleteSaleRequest = z.output<typeof CompleteSaleRequestSchema>;
export type LateEntry = z.infer<typeof LateEntrySchema>;
export type LateEntrySaleRequest = z.output<typeof LateEntrySaleRequestSchema>;
export type VerificationInput = z.infer<typeof VerificationInputSchema>;
export type SaleLineLot = z.infer<typeof SaleLineLotSchema>;
export type SaleLine = z.infer<typeof SaleLineSchema>;
export type SalePayment = z.infer<typeof SalePaymentSchema>;
export type Sale = z.infer<typeof SaleSchema>;
export type CounterSettings = z.infer<typeof CounterSettingsSchema>;
export type Receipt = z.infer<typeof ReceiptSchema>;
export type ReceiptPrintRequest = z.infer<typeof ReceiptPrintRequestSchema>;
export type ReceiptPrint = z.infer<typeof ReceiptPrintSchema>;
export type CounterProduct = z.infer<typeof CounterProductSchema>;
export type HoldSaleRequest = z.output<typeof HoldSaleRequestSchema>;
export type HeldSale = z.infer<typeof HeldSaleSchema>;
export type HeldSaleQuery = z.output<typeof HeldSaleQuerySchema>;
export type HeldSaleList = z.infer<typeof HeldSaleListSchema>;
export type StaleHeldSalesRemoved = z.infer<typeof StaleHeldSalesRemovedSchema>;
export type VoidSaleRequest = z.infer<typeof VoidSaleRequestSchema>;
export type SaleReturnRequest = z.output<typeof SaleReturnRequestSchema>;
export type SaleReturn = z.infer<typeof SaleReturnSchema>;

/** `GET /customers/:id/credit` (#93): what a credit customer owes now and may still take on credit. */
export const CustomerCreditSchema = z
  .object({
    customerId: z.uuid(),
    creditLimit: z.string(),
    balance: z
      .string()
      .meta({ description: 'What the customer owes: credit sales less voids, credited returns and payments.' }),
    available: z.string().meta({ description: 'The limit less the balance; never below zero.' }),
  })
  .meta({ id: 'CustomerCredit' });

/** `GET /customers/:id/statement`: a period, the last 30 days by default. */
export const CustomerStatementQuerySchema = z
  .object({
    from: z.iso.date().optional().meta({ description: 'First business date; 30 days before `to` by default.' }),
    to: z.iso.date().optional().meta({ description: 'Last business date; today by default.' }),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    path: ['from'],
    message: 'The period starts before it ends',
  });

export const CUSTOMER_ENTRY_TYPES = ['sale', 'void', 'return', 'payment', 'payment_void'] as const;

/**
 * A customer's statement (#93, FR-POS-9): what moved their balance in the period, oldest first, each with the balance
 * after it, between the balance before the period and the balance at its end. Payments received (#128) take off what
 * is owed; a voided payment adds it back.
 */
export const CustomerStatementSchema = z
  .object({
    customer: z.object({ id: z.uuid(), code: z.string(), name: z.string(), creditLimit: z.string() }),
    from: z.iso.date(),
    to: z.iso.date(),
    opening: z.string().meta({ description: 'What the customer owed before `from`.' }),
    closing: z.string().meta({ description: 'What the customer owed at the end of `to`.' }),
    entries: z.array(
      z.object({
        type: z.enum(CUSTOMER_ENTRY_TYPES),
        documentId: z.uuid(),
        number: z.string().meta({ description: 'The sale, void, return or customer payment number.' }),
        saleNumber: z.string().nullable().meta({ description: 'The sale it is or reverses; null for a payment.' }),
        businessDate: z.iso.date(),
        createdAt: z.iso.datetime({ offset: true }),
        amount: z.string().meta({ description: 'What it added to the balance; negative when it took off.' }),
        balance: z.string(),
      }),
    ),
  })
  .meta({ id: 'CustomerStatement' });

export type CustomerCredit = z.output<typeof CustomerCreditSchema>;
export type CustomerStatementQuery = z.output<typeof CustomerStatementQuerySchema>;
export type CustomerStatement = z.output<typeof CustomerStatementSchema>;
