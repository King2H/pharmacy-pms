# ADR-0010: Authorization: permission codes, editable roles, second-user approvals

- **Status:** Proposed
- **Date:** 2026-12-09
- **Decision owner:** King2H
- **Related:** Phase 1 §4.1–4.2, NFR-6 (OWASP ASVS L2), ADR-0009, issue #19

## Context

Pharmacies differ in who does what: in a small shop the owner sells and dispenses; in a larger one the roles are
split. Ethiopian rules (Phase 1 §3) tie dispensing of prescription and controlled medicines to the pharmacist's
qualification, not to whatever role a user is given. Some actions (large discounts, stock adjustments) need a
second person.

## Decision

1. **The API checks permission codes, never role names.** The codes are a registry in `packages/shared`
   (`PERMISSIONS`), mirrored by the `permission` table (seeded by migration; the API's database role cannot
   change it). A new code comes with a migration; a test compares the table with the registry. Each endpoint
   names its permission with `authorize(code)` after the session guard and in `operations.ts`
   (`x-permission` in the OpenAPI document). A few reads every signed-in user needs (the catalogue: products, generics,
   reference lists) name no permission; they are marked `everySignedInUser` in `operations.ts` (`x-permission:
   any signed-in user`), may only be GET, and the authorization matrix checks a user with no permission is let
   through (amended with #38).
2. **Roles are configuration.** A role is an editable bundle of permissions; a user can hold several. The seven
   default roles of Phase 1 §4.1 are seeded and can be changed like any other. Roles are deactivated, never
   deleted. The user's permissions are read with the session on every request, so a change applies at once.
3. **Qualification is checked as well as the permission.** Clinical permissions (`rx.dispense`,
   `rx.controlled`) also need the user's recorded qualification (pharmacist), which needs a licence number. A
   user granted one without it gets `QUALIFICATION_REQUIRED`, not `FORBIDDEN`, so the screen can say why.
4. **Approvals are a primitive.** A second user types their username and PIN or password at the same terminal
   (`verifyApproval`). Never the requester's own (also a database CHECK); the approver must hold the permission
   at that branch; wrong credentials count toward the approver's lockout. The approval is stored, append-only,
   in the transaction of the action it allowed (`recordApproval`).
5. **Someone can always manage access.** A change that would leave no active user holding both `users.manage`
   and `roles.manage` is refused (`LAST_ADMINISTRATOR`). Such changes take a transaction-level advisory lock,
   so two at once cannot each remove the other's administrator.
6. **Changing a user's access ends what it no longer allows.** Deactivation ends all their sessions; removing a
   branch ends their sessions at that branch. A reset password ends all sessions and clears the lockout.

## Consequences

**Positive**
- Roles can be fitted to each pharmacy without code changes; the code only knows permission codes.
- An authorization matrix test is generated from the operations list and the permission table: every
  protected endpoint is tested against a user lacking its permission and one holding only it.

**Negative / costs**
- One more database read per request (the user's permissions). Fine on a LAN; cache it with the session if it
  ever shows in profiles.
- Permission limits within a code ("discounts up to the role's limit") are not modelled yet; they come with
  the features that need them, as settings or role attributes.

## Amendment (#65): limits as role attributes

- The first limit is `role.adjustment_limit`: the value at cost of a stock adjustment a role may post alone (null:
  no limit; a new role starts at 0, so nothing passes unapproved until the pharmacy decides). A user's limit is the
  highest of their active roles that grant `inventory.adjust`, so adding a role never lowers it.
- Above it the request carries the approval (`ApprovalInput`) and the service verifies it before its transaction,
  so wrong attempts count even though nothing is posted, then records it in the transaction with what it allowed.
  Without one it answers `APPROVAL_REQUIRED` (403, `details.permission`), and the screen asks for an approver.
- Approval attempts and sign-ins share one per-computer `AttemptLimiter`. The discount limit (FR-POS-4) follows the
  same pattern.

## Amendment (#89): the discount limit

- `role.discount_limit_percent`: the share of a line's price a role may take off at the counter alone, in percent
  (null: no limit; a new role starts at 0). A user's limit is the highest of their active roles that grant
  `pos.discount`; a seller without it has 0. The limit is held against every line, the line's own discount and its
  share of the sale discount together, so a sale discount cannot pass what a line discount could not.
- The approver needs `pos.discount` too, and their own limit must cover the discount: `verifyApproval` takes a
  `covers` check, and an approver it refuses is `not_permitted` (audited like the other refusals).
- The approval is not part of the request the idempotency key stands for: the sale sent again with an approval after
  `APPROVAL_REQUIRED` is the same sale. It is stored with the sale (`sale.discount_approval_id`).
