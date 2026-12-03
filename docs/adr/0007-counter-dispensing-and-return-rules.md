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

## Consequences

**Positive**
- Fits both small and larger counters with the same build. Clinical controls are enforced by the API.

**Negative / costs**
- Two counter modes to test.

## Alternatives considered

- **Only one counter mode:** would not fit a large share of pharmacies.
