# Retention and deletion of personal data: decision record

Phase 3 QA, CA-20 (#179), finding S-18. The PMS keeps every record forever (R9). A patient may ask for their data to
be deleted, while medicine, prescription and tax records must be kept. This record states that conflict, lays out the
options and the questions for counsel, and keeps the decision once it is made.

**Status: open.** The decision is counsel's and the owner's. Every legal point below is **EVR** (to be validated by
counsel, through CA-05 and the [compliance checklist](compliance-checklist.md) rows R3, R9 and R10). Nothing here says
what the law requires, and nothing in the PMS changes until the decision is recorded below.

## What the PMS does today

- **Records are not deleted.** Patients, prescribers and products are deactivated, never deleted. Business documents
  are corrected by new documents. The only deletes are of working state, never of a record that has to be kept:
  - a held sale, when it is recalled or goes stale;
  - a prescription's items, replaced while the prescription is being edited;
  - a user's role and branch assignments when changed, and two-step secrets when reset;
  - a planned tax change withdrawn before it starts (approved and audited).
- **Attachments are permanent.** Prescription photos and expense receipts cannot be changed or deleted by the API's
  database user (ADR-0017).
- **The audit trail is permanent.** Triggers refuse to change or delete events, the database owner included, and the
  chain's hashes would show any change (ADR-0011). Patient events record the patient's number and *which* fields
  changed, not the values; patient reads record that a record was opened, by whom and when.
- **Backups are kept by rotation:** every backup from the last 14 days, and the newest of each of the last 8 weeks and
  12 months, so a backup can hold data for about a year after it was changed ([backup.md](backup.md)). Copies on USB
  drives and off site follow the pharmacy's own rotation.

## Personal data held

| Where | What |
|---|---|
| Patient record | Name, sex, date of birth (or estimated), phone, ID type and number, address, notes, allergies |
| Prescriptions | Patient, prescriber, medicines and directions, the photo of the paper prescription |
| Dispensing and sales | Which patient received which medicine, when, from whom; dispensing labels |
| Controlled-medicine register | Patient and prescriber of each controlled dispensing |
| Credit customers and receivables | Names, contact details, balances |
| Staff | Names, usernames, roles; their actions in the audit trail |
| Audit trail | User, time, address, action and record number for every change and every patient read |

## The conflict

- Under the Personal Data Protection Proclamation (2024), a patient may have a right to ask for erasure or
  correction. Whether that right applies to pharmacy records, and with what exceptions, is **EVR**.
- Medicine, prescription and controlled-register records, and invoices and accounting records, must be kept for set
  periods (R3, R9). Those periods are **EVR**.
- The audit trail and the registers are evidence for inspectors; changing them would destroy what they prove.

## Options

| Option | What it means | For | Against |
|---|---|---|---|
| A. Keep everything (today) | No deletion; deactivation only | Simple; registers and audit stay whole; matches R9 as written | May not satisfy an erasure request; data kept longer than any period requires |
| B. Anonymise after the retention period | After the period, replace a patient's name, phone, ID, address and notes with a placeholder, keeping the patient number, so registers and sales still add up | Keeps the records that must be kept, without the person | Needs the periods from counsel; prescription photos and old backups still hold the data unless also handled |
| C. Archive after the period | Move old records out of the running database to an encrypted archive, readable only for inspection | Smaller live database | More moving parts; still holds the data |
| D. Erase on request where the law allows | Anonymise one patient on request, outside the periods that require keeping | Answers the person | Must not touch what must be kept; needs a clear rule from counsel |

Whatever is chosen, the audit trail stays as it is. It holds patient numbers, not names (above), so anonymising the
patient record leaves no name in it. Whether a record's photo may be removed or must be kept is part of the
questions below.

## Questions for counsel

All **EVR**.

1. Does the right to erasure or correction under the Personal Data Protection Proclamation (2024) apply to pharmacy
   dispensing and prescription records? With what exceptions?
2. How long must each be kept, and from when: prescriptions (and their photos), controlled-medicine registers,
   dispensing records, invoices and accounting records?
3. After those periods, must the data be deleted or anonymised, or may it be kept?
4. Is replacing a patient's identifying details with a placeholder (option B) enough to count as anonymised?
5. Do encrypted backups have to follow the same periods? Is it enough that old backups expire by rotation?
6. Must patients be told how long their data is kept, and how (a notice at the counter, on the receipt)?
7. Does the pharmacy need to register or name a person responsible for personal data?

## Decision

| | |
|---|---|
| Option chosen | |
| Retention periods (by record type) | |
| Counsel's answer (reference, date) | |
| Decided by the owner (name, date) | |
| Follow-up issue for the PMS (setting, anonymisation, archive) | |

Once decided, the follow-up is built as its own issue: a retention setting per record type and, if chosen, an
audited anonymisation step. Until then, option A stays in force.
