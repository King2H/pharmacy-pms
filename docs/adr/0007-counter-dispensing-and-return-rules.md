# ADR-0007: Counter, dispensing and return rules

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision owner:** King2H
- **Related:** Phase 1 §2.2, §3.2 R3–R4, R12, D3, D5–D8

## Context

Counter practice varies between pharmacies, and prescription and controlled medicines need stronger controls.

## Decision

1. **Counter mode** per branch: *single step* (default; one user builds, verifies and takes payment) or
   *two steps* (pharmacist prepares and verifies a dispensing order; cashier takes payment). Stock is
   deducted when payment completes.
2. Product classes OTC, Rx and Controlled. Rx and Controlled lines need a linked prescription and
   verification by a user whose **qualification** permits it. Controlled items have no refills by default.
3. **Credit:** institutional credit customers with limits in V1. Individual patient credit is off by default.
4. **Customer returns** go to Quarantine by default. Only a pharmacist may return sealed, in-date items to
   sellable stock. Returns link to the original sale and lots.
5. **Near expiry:** warn only by default. Blocking sale below N days is a setting.
6. **EFDA registration number:** optional per product, with a report of products without one. Not a sale block.
7. Discounts have a maximum per role. Above it, another user approves with their own credentials. Nobody
   approves their own request.
8. Every sale submission carries an idempotency key.

### Implementation note (#92)

A void and a customer return are documents of their own (`sale_void`, `sale_return`); the sale is never changed.
A void reverses all of a sale while its shift is open, and only if nothing was returned; past that, corrections are
returns. Returned stock goes to the branch's Quarantine location, and `restock` (sealed and in date) is allowed only to
a user whose qualification grants `rx.dispense`, and only for a lot that could still be sold. Both reverse stock at the
original lots' cost (ADR-0016). A void above `pos.void_approval_above` needs a second user with `pos.void`, as in
point 7.

### Implementation note (#93)

Point 3: a sale paid partly or wholly on credit names the credit customer. The customer's balance (credit sales less
voids and returns refunded to credit) is derived, never stored (ADR-0016), and the limit is checked under a
per-customer lock inside the sale's transaction. Only active customers may take credit; a limit of 0 means no credit.
A return of a credit sale may be refunded to the account, up to what is still owed on that sale. Customer payments
and individual patient credit come later (M6).

### Implementation note (#112)

Point 2, in single-step mode: a sale that dispenses names one prescription, and each Rx or controlled line names the
item of it the line gives (the product prescribed, or a brand of the generic prescribed), within what is left on the
item. Every such sale is verified by a pharmacist: the seller when their qualification grants `rx.dispense`
(`rx.controlled` for a controlled line), otherwise a second user at the same terminal, checked with the approval
primitive and recorded as an approval of the sale. A controlled line needs a controlled prescription, the prescriber's
licence number and the patient's ID document (R4). What an item gave is kept on it (`dispensed_quantity`) and changed
only in the sale's or the void's transaction, under a lock on the prescription. Two-step mode (point 1) comes later.

### Implementation note (#113)

Point 1, two-step mode (`pos.counter_mode`, per branch): a dispensing order (`dispensing_order`, numbered `DO`) holds
the lines and their prescription items, and moves open → verified → paid, or cancelled until it is paid. The rules of
point 2 are checked when it is prepared, verified and paid, by the same code as the single-step sale, since an order
reserves nothing. The pharmacist verifies it signed in (the effective permission, so a druggist granted
`rx.dispense` by a role is still refused), and the sale paid for it records that pharmacist as its verifier with no
approval. Payment is the single-step sale's transaction with the order claimed under a lock first, so an order is
paid once and the sale and the order's status cannot disagree. In two-step mode the counter refuses to dispense a
prescription itself (`COUNTER_MODE`); over-the-counter sales are unchanged.

## Consequences

**Positive**
- Fits both small and larger counters with the same build. Clinical controls are enforced by the API.

**Negative / costs**
- Two counter modes to test.

## Alternatives considered

- **Only one counter mode:** would not fit a large share of pharmacies.
