# API error codes

Every error the API answers with uses one envelope (Phase 1 §10.1), `ErrorResponseSchema` in
`packages/shared/src/contracts/errors.ts`:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "The request is not valid",
    "details": { "issues": [{ "path": ["body", "lines", 0, "qty"], "message": "Too small: expected number to be >0", "code": "too_small" }] },
    "requestId": "3f2c9d1e-6a0b-4c1e-9d55-2f1f0c8e7a10"
  }
}
```

- `code` is a stable code from this page. Clients branch on it.
- `message` is for people. Its wording may change at any time; never parse it.
- `details` is always an object. For `VALIDATION_FAILED` it holds `issues`; each `path` starts with the request
  part (`body`, `query` or `params`).
- `requestId` is also in the response header `X-Request-Id` and in every server log line for the request, so a
  support request can be traced. A client may send its own `X-Request-Id` (letters, digits, `.`, `_`, `-`, up to 64).

Codes are a contract: a code is never renamed or reused for another meaning, and each has exactly one HTTP status.
A new code is added to `ERROR_CODES` in `packages/shared` and to this page in the same pull request; a test fails if
the two differ.

## Signing in and sessions (#18)

Every endpoint except those marked public in the OpenAPI document needs a session: the HTTP-only cookie
`pms_session` set by `POST /auth/login`. POST, PUT, PATCH and DELETE also need the header `X-CSRF-Token` with the
session's `csrfToken` (from the login answer or `GET /auth/session`). Without a session: `UNAUTHENTICATED`;
after a timeout: `SESSION_EXPIRED` (sign in again); after the idle lock time: `SESSION_LOCKED` (unlock with a
PIN). `ACCOUNT_LOCKED` and `TOO_MANY_ATTEMPTS` carry `details.retryAfterSeconds` and a `Retry-After` header.

## Permissions (#19)

Endpoints that need a permission answer `FORBIDDEN` without it, with `details.permission` naming the code
(`packages/shared/src/permissions.ts`). Clinical permissions also need a qualification: a user granted
`rx.dispense` who is not registered as a pharmacist gets `QUALIFICATION_REQUIRED`. The permission each endpoint
needs is in the OpenAPI document (`x-permission`).

## Codes

| Status | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_FAILED` | The request does not match its schema; see `details.issues`. |
| 400 | `MALFORMED_JSON` | The request body is not valid JSON. |
| 401 | `UNAUTHENTICATED` | Not signed in, or the session has ended: sign in again. |
| 401 | `INVALID_CREDENTIALS` | Wrong username, password or PIN. It never says which. |
| 401 | `INVALID_TWO_STEP_CODE` | The code is wrong, expired or already used, or the recovery code is wrong or already used. |
| 401 | `SESSION_EXPIRED` | The session timed out (idle or absolute limit): sign in again. |
| 403 | `CSRF_FAILED` | A POST, PUT, PATCH or DELETE without the session's `X-CSRF-Token` header. |
| 403 | `PASSWORD_CHANGE_REQUIRED` | The password must be changed (`POST /auth/password`) before anything else. |
| 403 | `TWO_STEP_REQUIRED` | The code from the authenticator app (or a recovery code) is still to be entered: `POST /auth/two-step/verify`. |
| 403 | `TWO_STEP_SETUP_REQUIRED` | This user must set up two-step sign-in first: `POST /auth/two-step/setup`, then `POST /auth/two-step/confirm`. |
| 403 | `NO_BRANCH_ACCESS` | The user does not work in that branch, or must name one (`branchCode`). |
| 403 | `FORBIDDEN` | The user lacks the permission (`details.permission`) for this action. |
| 403 | `QUALIFICATION_REQUIRED` | A clinical action that needs a professional qualification the user does not have (`details.permission`). |
| 403 | `APPROVAL_FAILED` | The approval was refused: wrong credentials, the requester approving themselves, or an approver without the permission (`details.reason`). |
| 403 | `APPROVAL_REQUIRED` | The action is above the user's limit: send it again with a second user's approval (`details.permission`). |
| 403 | `VERIFICATION_REQUIRED` | A pharmacist verifies a sale that dispenses a prescription: send it again with the credentials of a user whose qualification grants `details.permission`. |
| 403 | `STOCK_COUNT_REVIEWER` | Someone who started or counted this count cannot post it: another reviewer must. |
| 404 | `NOT_FOUND` | No such address, or no such record. |
| 409 | `ALREADY_SET_UP` | This step of setup (organization, first administrator) has already been done; it runs once. |
| 413 | `PAYLOAD_TOO_LARGE` | The request body is larger than the API accepts (1 MB; 16 MB for an import). |
| 409 | `TWO_STEP_NOT_ALLOWED` | Two-step sign-in cannot be changed this way (`details.reason`): not_set_up, not_pending (no code is waiting), nothing_to_confirm, required (it cannot be turned off for this user), needs_password_sign_in (not from a PIN session), own_account (reset your own from your account). |
| 409 | `ALREADY_EXISTS` | A record with that username, code, name or TIN already exists (`details.field`). |
| 422 | `MARKUP_ABOVE_CAP` | The price is above the category's maximum markup over cost (`details.maxPrice`), and the setting `pricing.markup_cap_mode` blocks it. |
| 409 | `PRICE_IN_FORCE` | Only a price that has not started can be cancelled; set a new price instead. |
| 409 | `COST_CHANGED` | A newer cost has arrived since the prices were reviewed (`details.baseUnitCost`); review them against it. |
| 409 | `UNIT_NOT_SELLABLE` | The unit is not sellable or not active, so it has no selling price. |
| 409 | `PURCHASE_ORDER_STATUS` | The purchase order's status does not allow this (`details.status`): only a draft changes or is sent. |
| 409 | `BATCH_STATUS` | The batch's status does not allow this (`details.status`): only an ok batch is blocked, only a blocked one unblocked. |
| 409 | `STOCK_TRANSFER_STATUS` | The stock transfer's status does not allow this (`details.status`): only a draft changes or is posted. |
| 422 | `STOCK_TRANSFER_NOT_VALID` | The stock transfer is no longer valid (`details.issues`), such as a lot that expired or a source location without enough stock; nothing was posted. |
| 422 | `STOCK_COUNT_NOT_VALID` | The count cannot be submitted or posted as it is (`details.issues`): lines not counted, or stock moved since. |
| 409 | `GOODS_RECEIPT_STATUS` | The goods receipt's status does not allow this (`details.status`): only a draft changes or is posted. |
| 422 | `GOODS_RECEIPT_NOT_VALID` | The goods receipt has errors (`details.issues`), such as an expired line; nothing was posted. |
| 409 | `GOODS_RECEIPT_WARNINGS` | The goods receipt has warnings (`details.issues`) that were not confirmed; post again with `confirmWarnings`. |
| 409 | `SUPPLIER_PAYMENT_STATUS` | The supplier payment is already voided (`details.status`). |
| 422 | `TAX_CHANGE_DATE` | A tax change starts after today (`details.earliest`); a regime also on the first day of a Gregorian or Ethiopian month (`details.reason`: `past` or `period`). |
| 409 | `TAX_CHANGE_EXISTS` | A change of the same tax rule already starts that day (`details.effectiveFrom`): withdraw it first. |
| 409 | `TAX_CHANGE_STARTED` | The tax change is already in force (`details.effectiveFrom`): add a later change instead. |
| 409 | `EXPENSE_STATUS` | The expense is already voided (`details.status`). |
| 409 | `SUPPLIER_CREDIT_NOTE_STATUS` | The supplier credit note is already voided (`details.status`). |
| 409 | `INVOICE_BALANCE_EXCEEDED` | More than the open balance of a supplier invoice (`details.invoiceId`, `details.open`); nothing was posted. |
| 409 | `STOCK_COUNT_STATUS` | The count's status does not allow this (`details.status`, `details.action`). |
| 409 | `STOCK_COUNT_OVERLAP` | Another unfinished count already covers some of these lots (`details.number`): finish or cancel it first. |
| 409 | `SHIFT_NOT_OPEN` | The user has no open shift at this branch, or the shift named is closed: open one first. |
| 409 | `SHIFT_ALREADY_OPEN` | A shift is already open on that drawer or for that user (`details.reason`: `drawer` or `user`, `details.number`). |
| 409 | `CASH_INSUFFICIENT` | A pay-out larger than the cash the drawer should hold (`details.available`). |
| 422 | `VARIANCE_NOTE_REQUIRED` | The count differs from the expected cash by more than `shift.variance_note_threshold`: close again with a note. |
| 409 | `INSUFFICIENT_STOCK` | Not enough stock: the lot at that location for the movement, or the sellable stock of the product for an allocation (`details.available`); nothing was posted. |
| 409 | `LOT_NOT_SELLABLE` | The lot chosen instead of FEFO cannot be sold (`details.restriction`): expired, recalled, blocked, in Quarantine, too close to expiry for `expiry.sale_block_days` or not at a sellable location, or it holds nothing there. |
| 409 | `PRESCRIPTION_REQUIRED` | A prescription or controlled medicine (`details.line`, `details.productClass`) is sold only by dispensing a prescription. |
| 409 | `PRICE_MISSING` | The unit has no selling price in force (`details.line`, `details.unitId`): set one first. |
| 422 | `BELOW_COST` | The discount takes a line below what its stock cost (`details.line`); allowed only with the setting pos.allow_below_cost. |
| 422 | `PAYMENT_MISMATCH` | The payments do not add up to the sale total (`details.total`, `details.paid`); nothing was recorded. |
| 409 | `PAYMENT_REFERENCE_USED` | A payment reference was already used with this payment method (`details.reference`, by `details.document.type` `details.document.number`): a transaction id is taken once, voided documents included. A user with `details.permission` may approve taking it again (`referenceApproval`). |
| 409 | `IDEMPOTENCY_KEY_REUSED` | This idempotency key was already used for a different request (`details.number`, the sale, payment, credit note or expense it made): make a new key for a new document. |
| 422 | `LATE_ENTRY_TIME` | A late entry's real time is refused (`details.reason`): `future`, or `too_old`, more than `details.maxDays` days (`pos.late_entry_days`) before it is entered. |
| 409 | `BATCH_NOT_CORRECTABLE` | This lot's batch cannot be corrected (`details.reason`): `source`, it did not come on a goods receipt or opening stock; `recalled`, its batch is recalled; `empty`, nothing is left of it. |
| 409 | `PAPER_SLIP_ENTERED` | This paper slip was already entered at the branch, as sale `details.number`. |
| 409 | `SALE_NOT_VOIDABLE` | The sale cannot be voided (`details.reason`): `voided` already, `returned` (it has returns), or `shift_closed` (a void is made only in the open shift the sale was made in; take a return instead). |
| 409 | `SALE_VOIDED` | The sale was voided (`details.number`): nothing of it can be returned. |
| 409 | `DAY_CLOSED` | The business day of the document is closed (#94): nothing more is dated on or before the branch's last closed day. |
| 409 | `DAY_NOT_CLOSABLE` | The business day cannot be closed (`details.reason`): `open_shifts` (`details.shifts` lists the shifts of that day or before still open), `closed` (that day or a later one is closed already) or `future` (the day has not begun). |
| 409 | `CREDIT_LIMIT_EXCEEDED` | The credit would take the customer past their limit: `details` gives the `limit`, the `balance` owed and the `credit` asked for. |
| 409 | `CUSTOMER_PAYMENT_STATUS` | The customer payment is already voided (`details.status`). |
| 409 | `PAYMENT_EXCEEDS_BALANCE` | More than the customer owes: the payment over their balance (`details.balance`), or an allocation over what a sale still owes (`details.sale`, `details.owed`); nothing was posted. |
| 409 | `PRESCRIPTION_STATUS` | The prescription cannot be changed or dispensed this way (`details.reason`): `cancelled`, `dispensed` (nothing is left on it), `expired` (past its last valid day) or `dispensing_started` (something was given, so its items are kept as they are). |
| 409 | `PRESCRIPTION_BALANCE_EXCEEDED` | A line asks for more than is left on its prescription item: `details` gives the `line` and the `balance` in base units. |
| 409 | `CONTROLLED_DETAILS_MISSING` | A controlled medicine is dispensed only with the details R4 asks for: `details.missing` lists `prescriberLicence` and/or `patientIdDocument`. |
| 409 | `COUNTER_MODE` | Not done in the branch's counter mode (`details.mode`, pos.counter_mode): in `two_step` a prescription is dispensed through a dispensing order, in `single_step` there are no dispensing orders. |
| 409 | `DISPENSING_ORDER_STATUS` | The dispensing order is not in a status that allows this (`details.status`): only an open order is verified, only an open or verified one is cancelled, and only a verified one (or an open one that dispenses no prescription) is paid. |
| 409 | `ALLERGY_CHECK_REQUIRED` | The verification needs the pharmacist's allergy check (`details.reason`): `not_recorded` (ask the patient and record their allergies first), `not_acknowledged` (send `allergyCheck.recordSeen`), `changed` (the record changed since it was seen), or `override_required` (`details.warnings`, given only to a requester who may see patients, lists the exact generic matches; send `allergyCheck.override` with a reason and a note). `details.status` and `details.changedAt` give the record as it stands. |
| 409 | `ALLERGY_STATUS` | The patient's allergy status does not allow this (`details.status`): *no known allergies* is confirmed only for a patient without allergy entries. |
| 409 | `CONTROLLED_SIGN_OFF_REQUIRED` | A count that holds controlled medicines is posted only once a pharmacist (rx.controlled) has signed them off (R4); `details.lines` counts its controlled lines. |
| 409 | `LABELS_UNAVAILABLE` | Dispensing labels cannot be printed (`details.reason`): `voided` sale, `cancelled` order, order `not_verified` yet, or `nothing` to label (no line gives a prescription item). |
| 409 | `ATTACHMENT_LIMIT` | The record already has as many attachments as it may (`details.limit`). |
| 422 | `IMPORT_NOT_VALID` | Some rows of the import have errors, so nothing was imported; `details.report` lists them (as the dry run does). |
| 409 | `LAST_ADMINISTRATOR` | The change would leave no active user able to manage users and roles. |
| 423 | `SESSION_LOCKED` | The terminal locked after being idle: unlock with a PIN (`POST /auth/switch`). |
| 423 | `ACCOUNT_LOCKED` | Too many wrong passwords or PINs: the account is locked for a while (`details.retryAfterSeconds`). |
| 429 | `TOO_MANY_ATTEMPTS` | Too many failed sign-ins from this computer: wait (`details.retryAfterSeconds`). |
| 500 | `INTERNAL_ERROR` | An unexpected error. The server log has the details under the `requestId`; the response never does. |
