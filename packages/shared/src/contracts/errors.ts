import { z } from 'zod';

/**
 * Every error code the API can answer with (Phase 1 §10.1). Codes are a contract: clients branch on them, so
 * a code is never renamed or reused for another meaning. Each has exactly one HTTP status. A new code is added
 * here and to docs/api-errors.md in the same pull request (a test compares them).
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: { status: 400, description: 'The request does not match its schema; see `details.issues`.' },
  MALFORMED_JSON: { status: 400, description: 'The request body is not valid JSON.' },
  UNAUTHENTICATED: { status: 401, description: 'Not signed in, or the session has ended: sign in again.' },
  INVALID_CREDENTIALS: { status: 401, description: 'Wrong username, password or PIN. It never says which.' },
  SESSION_EXPIRED: { status: 401, description: 'The session timed out (idle or absolute limit): sign in again.' },
  CSRF_FAILED: {
    status: 403,
    description: "A POST, PUT, PATCH or DELETE without the session's `X-CSRF-Token` header.",
  },
  PASSWORD_CHANGE_REQUIRED: {
    status: 403,
    description: 'The password must be changed (`POST /auth/password`) before anything else.',
  },
  TWO_STEP_REQUIRED: {
    status: 403,
    description:
      'The code from the authenticator app (or a recovery code) is still to be entered: `POST /auth/two-step/verify`.',
  },
  TWO_STEP_SETUP_REQUIRED: {
    status: 403,
    description:
      'This user must set up two-step sign-in first: `POST /auth/two-step/setup`, then `POST /auth/two-step/confirm`.',
  },
  INVALID_TWO_STEP_CODE: {
    status: 401,
    description: 'The code is wrong, expired or already used, or the recovery code is wrong or already used.',
  },
  TWO_STEP_NOT_ALLOWED: {
    status: 409,
    description:
      'Two-step sign-in cannot be changed this way (`details.reason`): not_set_up, not_pending (no code is waiting), nothing_to_confirm, required (it cannot be turned off for this user), needs_password_sign_in (not from a PIN session), own_account (reset your own from your account).',
  },
  NO_BRANCH_ACCESS: {
    status: 403,
    description: 'The user does not work in that branch, or must name one (`branchCode`).',
  },
  FORBIDDEN: { status: 403, description: 'The user lacks the permission (`details.permission`) for this action.' },
  QUALIFICATION_REQUIRED: {
    status: 403,
    description:
      'A clinical action that needs a professional qualification the user does not have (`details.permission`).',
  },
  APPROVAL_FAILED: {
    status: 403,
    description:
      'The approval was refused: wrong credentials, the requester approving themselves, or an approver without the permission (`details.reason`).',
  },
  APPROVAL_REQUIRED: {
    status: 403,
    description:
      "The action is above the user's limit: send it again with a second user's approval (`details.permission`).",
  },
  VERIFICATION_REQUIRED: {
    status: 403,
    description:
      'A pharmacist verifies a sale that dispenses a prescription: send it again with the credentials of a user whose qualification grants `details.permission`.',
  },
  NOT_FOUND: { status: 404, description: 'No such address, or no such record.' },
  ALREADY_SET_UP: {
    status: 409,
    description: 'This step of setup (organization, first administrator) has already been done; it runs once.',
  },
  PAYLOAD_TOO_LARGE: {
    status: 413,
    description: 'The request body is larger than the API accepts (1 MB; 16 MB for an import).',
  },
  ALREADY_EXISTS: {
    status: 409,
    description: 'A record with that username, code, name or TIN already exists (`details.field`).',
  },
  MARKUP_ABOVE_CAP: {
    status: 422,
    description:
      "The price is above the category's maximum markup over cost (`details.maxPrice`), and the setting `pricing.markup_cap_mode` blocks it.",
  },
  PRICE_IN_FORCE: {
    status: 409,
    description: 'Only a price that has not started can be cancelled; set a new price instead.',
  },
  COST_CHANGED: {
    status: 409,
    description:
      'A newer cost has arrived since the prices were reviewed (`details.baseUnitCost`); review them against it.',
  },
  UNIT_NOT_SELLABLE: {
    status: 409,
    description: 'The unit is not sellable or not active, so it has no selling price.',
  },
  PURCHASE_ORDER_STATUS: {
    status: 409,
    description: "The purchase order's status does not allow this (`details.status`): only a draft changes or is sent.",
  },
  BATCH_STATUS: {
    status: 409,
    description:
      "The batch's status does not allow this (`details.status`): only an ok batch is blocked, only a blocked one unblocked.",
  },
  STOCK_TRANSFER_STATUS: {
    status: 409,
    description:
      "The stock transfer's status does not allow this (`details.status`): only a draft changes or is posted.",
  },
  STOCK_TRANSFER_NOT_VALID: {
    status: 422,
    description:
      'The stock transfer is no longer valid (`details.issues`), such as a lot that expired or a source location without enough stock; nothing was posted.',
  },
  GOODS_RECEIPT_STATUS: {
    status: 409,
    description:
      "The goods receipt's status does not allow this (`details.status`): only a draft changes or is posted.",
  },
  GOODS_RECEIPT_NOT_VALID: {
    status: 422,
    description: 'The goods receipt has errors (`details.issues`), such as an expired line; nothing was posted.',
  },
  GOODS_RECEIPT_WARNINGS: {
    status: 409,
    description:
      'The goods receipt has warnings (`details.issues`) that were not confirmed; post again with `confirmWarnings`.',
  },
  SUPPLIER_PAYMENT_STATUS: {
    status: 409,
    description: 'The supplier payment is already voided (`details.status`).',
  },
  CUSTOMER_PAYMENT_STATUS: {
    status: 409,
    description: 'The customer payment is already voided (`details.status`).',
  },
  PAYMENT_EXCEEDS_BALANCE: {
    status: 409,
    description:
      'The payment, or its allocation, is more than the customer owes: `details` gives the `balance` owed (or the sale and what is `owed` on it).',
  },
  TAX_CHANGE_DATE: {
    status: 422,
    description:
      'A tax change starts after today (`details.earliest`); a regime also on the first day of a Gregorian or Ethiopian month.',
  },
  TAX_CHANGE_EXISTS: {
    status: 409,
    description: 'A change of the same tax rule already starts that day (`details.effectiveFrom`): withdraw it first.',
  },
  TAX_CHANGE_STARTED: {
    status: 409,
    description: 'The tax change is already in force (`details.effectiveFrom`): add a later change instead.',
  },
  EXPENSE_STATUS: {
    status: 409,
    description: 'The expense is already voided (`details.status`).',
  },
  SUPPLIER_CREDIT_NOTE_STATUS: {
    status: 409,
    description: 'The supplier credit note is already voided (`details.status`).',
  },
  INVOICE_BALANCE_EXCEEDED: {
    status: 409,
    description:
      'More than the open balance of a supplier invoice (`details.invoiceId`, `details.open`); nothing was posted.',
  },
  STOCK_COUNT_STATUS: {
    status: 409,
    description: "The count's status does not allow this (`details.status`, `details.action`).",
  },
  STOCK_COUNT_OVERLAP: {
    status: 409,
    description:
      'Another unfinished count already covers some of these lots (`details.number`): finish or cancel it first.',
  },
  STOCK_COUNT_NOT_VALID: {
    status: 422,
    description:
      'The count cannot be submitted or posted as it is (`details.issues`): lines not counted, or stock moved since.',
  },
  STOCK_COUNT_REVIEWER: {
    status: 403,
    description: 'Someone who started or counted this count cannot post it: another reviewer must.',
  },
  SHIFT_NOT_OPEN: {
    status: 409,
    description: 'The user has no open shift at this branch, or the shift named is closed: open one first.',
  },
  SHIFT_ALREADY_OPEN: {
    status: 409,
    description:
      'A shift is already open on that drawer or for that user (`details.reason`: `drawer` or `user`, `details.number`).',
  },
  CASH_INSUFFICIENT: {
    status: 409,
    description: 'A pay-out larger than the cash the drawer should hold (`details.available`).',
  },
  VARIANCE_NOTE_REQUIRED: {
    status: 422,
    description:
      'The count differs from the expected cash by more than `shift.variance_note_threshold`: close again with a note.',
  },
  INSUFFICIENT_STOCK: {
    status: 409,
    description:
      'Not enough stock: the lot at that location for the movement, or the sellable stock of the product for an ' +
      'allocation (`details.available`); nothing was posted.',
  },
  LOT_NOT_SELLABLE: {
    status: 409,
    description:
      'The lot chosen instead of FEFO cannot be sold (`details.restriction`): expired, recalled, blocked, in ' +
      'Quarantine, too close to expiry for `expiry.sale_block_days` or not at a sellable location, or it holds ' +
      'nothing there.',
  },
  PRESCRIPTION_REQUIRED: {
    status: 409,
    description:
      'A prescription or controlled medicine (`details.line`, `details.productClass`) is sold only by dispensing a prescription.',
  },
  PRICE_MISSING: {
    status: 409,
    description: 'The unit has no selling price in force (`details.line`, `details.unitId`): set one first.',
  },
  BELOW_COST: {
    status: 422,
    description:
      'The discount takes a line below what its stock cost (`details.line`); allowed only with the setting pos.allow_below_cost.',
  },
  PAYMENT_MISMATCH: {
    status: 422,
    description:
      'The payments do not add up to the sale total (`details.total`, `details.paid`); nothing was recorded.',
  },
  PAYMENT_REFERENCE_USED: {
    status: 409,
    description:
      'A payment reference was already used with this payment method (`details.reference`, by `details.document.type` `details.document.number`): a transaction id is taken once, voided documents included. A user with `details.permission` may approve taking it again (`referenceApproval`).',
  },
  IDEMPOTENCY_KEY_REUSED: {
    status: 409,
    description:
      'This idempotency key was already used for a different request (`details.number`, the sale, payment, credit note or expense it made): make a new key for a new document.',
  },
  SALE_NOT_VOIDABLE: {
    status: 409,
    description:
      'The sale cannot be voided (`details.reason`): `voided` already, `returned` (it has returns), or `shift_closed` (a void is made only in the open shift the sale was made in; take a return instead).',
  },
  SALE_VOIDED: {
    status: 409,
    description: 'The sale was voided (`details.number`): nothing of it can be returned.',
  },
  DAY_CLOSED: {
    status: 409,
    description:
      "The business day of the document is closed (#94): nothing more is dated on or before the branch's last closed day.",
  },
  DAY_NOT_CLOSABLE: {
    status: 409,
    description:
      'The business day cannot be closed (`details.reason`): `open_shifts` (`details.shifts` lists the shifts of that day or before still open), `closed` (that day or a later one is closed already) or `future` (the day has not begun).',
  },
  CREDIT_LIMIT_EXCEEDED: {
    status: 409,
    description:
      'The credit would take the customer past their limit: `details` gives the `limit`, the `balance` owed and the `credit` asked for.',
  },
  PRESCRIPTION_STATUS: {
    status: 409,
    description:
      'The prescription cannot be changed or dispensed this way (`details.reason`): `cancelled`, `dispensed` (nothing is left on it), `expired` (past its last valid day) or `dispensing_started` (something was given, so its items are kept as they are).',
  },
  PRESCRIPTION_BALANCE_EXCEEDED: {
    status: 409,
    description:
      'A line asks for more than is left on its prescription item: `details` gives the `line` and the `balance` in base units.',
  },
  CONTROLLED_DETAILS_MISSING: {
    status: 409,
    description:
      'A controlled medicine is dispensed only with the details R4 asks for: `details.missing` lists `prescriberLicence` and/or `patientIdDocument`.',
  },
  COUNTER_MODE: {
    status: 409,
    description:
      "Not done in the branch's counter mode (`details.mode`, pos.counter_mode): in `two_step` a prescription is dispensed through a dispensing order, in `single_step` there are no dispensing orders.",
  },
  DISPENSING_ORDER_STATUS: {
    status: 409,
    description:
      'The dispensing order is not in a status that allows this (`details.status`): only an open order is verified, only an open or verified one is cancelled, and only a verified one (or an open one that dispenses no prescription) is paid.',
  },
  LATE_ENTRY_TIME: {
    status: 422,
    description:
      "A late entry's real time is refused (`details.reason`): `future`, or `too_old`, more than `details.maxDays` days (`pos.late_entry_days`) before it is entered.",
  },
  BATCH_NOT_CORRECTABLE: {
    status: 409,
    description:
      "This lot's batch cannot be corrected (`details.reason`): `source`, it did not come on a goods receipt or opening stock; `recalled`, its batch is recalled; `empty`, nothing is left of it.",
  },
  PAPER_SLIP_ENTERED: {
    status: 409,
    description: 'This paper slip was already entered at the branch, as sale `details.number`.',
  },
  ALLERGY_CHECK_REQUIRED: {
    status: 409,
    description:
      "The verification needs the pharmacist's allergy check (`details.reason`): `not_recorded` (ask the patient and record their allergies first), `not_acknowledged` (send `allergyCheck.recordSeen`), `changed` (the record changed since it was seen), or `override_required` (`details.warnings`, given only to a requester who may see patients, lists the exact generic matches; send `allergyCheck.override` with a reason and a note). `details.status` and `details.changedAt` give the record as it stands.",
  },
  ALLERGY_STATUS: {
    status: 409,
    description:
      "The patient's allergy status does not allow this (`details.status`): *no known allergies* is confirmed only for a patient without allergy entries.",
  },
  CONTROLLED_SIGN_OFF_REQUIRED: {
    status: 409,
    description:
      'A count that holds controlled medicines is posted only once a pharmacist (rx.controlled) has signed them off (R4); `details.lines` counts its controlled lines.',
  },
  LABELS_UNAVAILABLE: {
    status: 409,
    description:
      'Dispensing labels cannot be printed (`details.reason`): `voided` sale, `cancelled` order, order `not_verified` yet, or `nothing` to label (no line gives a prescription item).',
  },
  ATTACHMENT_LIMIT: {
    status: 409,
    description: 'The record already has as many attachments as it may (`details.limit`).',
  },
  IMPORT_NOT_VALID: {
    status: 422,
    description:
      'Some rows of the import have errors, so nothing was imported; `details.report` lists them (as the dry run does).',
  },
  LAST_ADMINISTRATOR: {
    status: 409,
    description: 'The change would leave no active user able to manage users and roles.',
  },
  SESSION_LOCKED: {
    status: 423,
    description: 'The terminal locked after being idle: unlock with a PIN (`POST /auth/switch`).',
  },
  ACCOUNT_LOCKED: {
    status: 423,
    description: 'Too many wrong passwords or PINs: the account is locked for a while (`details.retryAfterSeconds`).',
  },
  TOO_MANY_ATTEMPTS: {
    status: 429,
    description: 'Too many failed sign-ins from this computer: wait (`details.retryAfterSeconds`).',
  },
  INTERNAL_ERROR: {
    status: 500,
    description: 'An unexpected error; the server log has the details under the `requestId`.',
  },
} as const satisfies Record<string, { status: number; description: string }>;

export type ErrorCode = keyof typeof ERROR_CODES;

export const ValidationIssueSchema = z.object({
  /** Where the problem is, starting with the request part: ["body", "lines", 0, "qty"]. */
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
  code: z.string(),
});

/** The body of every error response. */
export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: z.string().meta({ description: 'A stable code from docs/api-errors.md; clients branch on it.' }),
      message: z.string().meta({ description: 'For people. Wording may change; never parse it.' }),
      details: z.record(z.string(), z.unknown()),
      requestId: z.string().meta({ description: 'Also in the server log, to trace a support request.' }),
    }),
  })
  .meta({ id: 'ErrorResponse' });

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;
