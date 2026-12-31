# Pilot readiness review

Status: **not ready for the pilot.** Reviewed on 28 December 2026, at `main` 4e6d97c, against the pilot go/no-go
criteria of the revised architecture review (§13.1). Part of epic #11.

The pilot is one pharmacy, running the PMS alongside its paper records. This review lists each criterion, what shows
it, and what is still missing. A criterion counts as met only where the evidence is in the repository, in CI or in a
closed issue.

**In short.** The software side of the pilot gate is done:

- every corrective action that is code is merged and tested in CI;
- the restore drill, the load test, the accessibility checks and the security scan have passed.

What is left is mostly people, paper and premises, and only the owner or the named validators can close it:

- the plug-pull drill on the pilot server;
- the signed key custody record;
- the pharmacist's sign-off;
- counsel's and the tax adviser's answers (CA-05, CA-17);
- names for the incident procedure;
- training.

One gap needed code: the stack started with the example database passwords (finding 1 below, fixed by #184).

The PMS is not declared ready for the pilot or for production by this review. The owner decides.

## 1. The pilot criteria (§13.1)

Status: **Met**, with evidence; **Not met**, with what is missing; **During the pilot**, which can only be shown by
running it.

### Technical

| Criterion | Status | Evidence, or what is missing | Closed by |
|---|---|---|---|
| CI green | **Met** | All six checks passed on `main` 4e6d97c (the merge of PR #182). Recheck on the commit that goes to the pilot. | — |
| All P0 closed | **Not met** | Of the five P0 items, CA-02 (#155) and CA-04 (#160) are closed. CA-01 (#151) waits on the signed key custody record. CA-05 and CA-17 wait on the validators; see Regulatory. | Owner, validators |
| CA-18, CA-19, CA-21 closed | **Not met** | CA-18 (#164) and CA-19 (#167) are closed. CA-21 (#158) needs the plug-pull drill on the pilot server, with the UPS shutdown ([power.md](power.md)). A container test cannot show what the server's own disk keeps. | Owner, on site |
| Disposable load test met | **Met** | With 6 tills, sale p95 was 41 ms (target 500 ms) and search p95 14 ms (target 200 ms) ([performance.md](performance.md)). | — |

### Backup and recovery

| Criterion | Status | Evidence, or what is missing | Closed by |
|---|---|---|---|
| §9.5 restore test passed, with measured RTO | **Met** | The measured RTO from the first step to the first sale was 56 s (target 1 hour), and the RPO was as designed ([restore-drill.md](restore-drill.md)). | — |
| Weekly verification running | **Not met** | Built and tested: the weekly restore test, and the status page warns after 8 days without one ([backup.md](backup.md)). "Running" can only be shown on the pilot server, after its first week. | Owner, on site |
| Key custody signed | **Not met** | [key-custody-record.md](key-custody-record.md) is blank. | Owner |
| USB rotation in place | **Not met** | Described in [backup.md](backup.md#the-usb-rotation-v1s-off-site-copy): two USB drives in two places, one always away from the pharmacy. In V1 it is the only off-site copy. Putting them in place is the owner's. | Owner |

### Clinical

| Criterion | Status | Evidence, or what is missing | Closed by |
|---|---|---|---|
| CA-04 closed | **Met** | #160, closed. | — |
| The pilot pharmacist signs off labels, registers, verification and the allergy workflow | **Not met** | No sign-off is recorded, and no pharmacist is named (compliance checklist A3). | Pilot pharmacist |

### Regulatory

| Criterion | Status | Evidence, or what is missing | Closed by |
|---|---|---|---|
| CA-05 answered: licensing, prescriptions, controlled medicines, labels, retention | **Not met** | Every answer in [compliance-checklist.md](compliance-checklist.md) is blank, from A1 to R12. The retention question is in [data-retention.md](data-retention.md). All are **EVR**. | Pharmacist, tax adviser, counsel |
| CA-17 resolved: the fiscal receipt and tax regime | **Not met** | It depends on checklist A2: whether the pilot is VAT-registered. If it is, it cannot go live until the e-invoicing adapter is accredited and active, and that adapter is not built ([ADR-0013](adr/0013-tax-regimes-and-fiscal-receipts.md)). If it is not, it can go live with receipts marked "not a tax receipt", once the tax adviser confirms that in writing. | Owner (A2), tax adviser |

### Financial

| Criterion | Status | Evidence, or what is missing | Closed by |
|---|---|---|---|
| Day close and cash reconcile daily for 2 weeks in the parallel run | **During the pilot** | Day close, the cash count and late entry of paper sales are built and tested (#94, #164). The two weeks are the pilot's first weeks. | Owner, pilot staff |

### Security

| Criterion | Status | Evidence, or what is missing | Closed by |
|---|---|---|---|
| Default passwords changed | **Not met** | Users, `MFA_KEY` and, since #184, the database passwords: the stack refuses every example value. Still to be shown on the pilot server at installation. | Owner at installation |
| Break-glass procedure documented | **Met** | [two-step-sign-in.md](two-step-sign-in.md#break-glass-at-the-server-console) (#170). | — |
| Backups encrypted | **Met** | GPG to the owner's public key, with the private key kept off the server. The backup service refuses to run without the public key ([backup.md](backup.md); seen again in #181's test). | — |

On default passwords:
- Users: each administrator's first password is one-time and must be changed at the first sign-in.
- `MFA_KEY`: the API refuses the example key.
- Database: before #184, the stack started with the example passwords `change-me-owner` and `change-me-api`. Now the API and the migrate step refuse both.

### Usability

| Criterion | Status | Evidence, or what is missing | Closed by |
|---|---|---|---|
| Automated accessibility pass on core screens | **Met** | axe found nothing on all 10 core screens, in Amharic and English, on the production images ([accessibility.md](accessibility.md), #173). | — |
| Users trained in both languages | **Not met** | No training is recorded. The Amharic texts also need a native speaker's review before release (ADR-0012), which is not recorded either. | Owner |

### Way out

| Criterion | Status | Evidence, or what is missing | Closed by |
|---|---|---|---|
| Rollback plan to paper | **Met** | [paper-fallback.md](paper-fallback.md): when to switch to paper, the slips, and entering them afterwards (#164). It covers an outage. A decision to end the pilot and stay on paper is the owner's, and the paper records kept in the parallel run already carry it. | — |
| Named support contact | **Not met** | The "who decides" table in [incident-response.md](incident-response.md) has blanks for the deputy, the pharmacist in charge, counsel and whoever looks after the server. | Owner |
| Incident procedure | **Not met** | Written ([incident-response.md](incident-response.md), #179), but still a draft, waiting for the owner's approval. | Owner |

## 2. Findings

1. **The stack started with the example database passwords. Fixed by #184.**
   - What happens: `deploy/.env.example` holds `POSTGRES_PASSWORD=change-me-owner` and `API_DB_PASSWORD=change-me-api`. A server installed without editing them runs with passwords anyone with the repository knows. The API already refuses the example `MFA_KEY`.
   - Fixed by #184: the API refuses to start, and the migrate step refuses to run, if either address carries an example password. The message names the setting and never prints the password.
2. **A VAT-registered pilot cannot start.** The e-invoicing adapter is not built. Checklist A2 decides whether this matters, so it is the first question to answer.
3. **Open proposals that are not pilot criteria.** They are recorded for the owner's decision and do not block the pilot:
   - the threat model's follow-ups ([threat-model.md](threat-model.md));
   - Permissions-Policy and Cross-Origin-Embedder-Policy, left open in #181;
   - the two ZAP notices proposed for acceptance ([performance.md](performance.md)).

## 3. Before production (§13.2), for reference

These come after the pilot. None is met yet, and none blocks the pilot.

| Area | Status |
|---|---|
| Pilot criteria held for 4 weeks, and a user-test report with no unresolved critical task failures | After the pilot |
| Security: CA-08, CA-20 and CA-14 closed; ZAP with no High alerts | Issues #170, #179 and #181 are closed, and ZAP shows no High alerts. CA-20's own "done when" still needs the documents approved and the retention setting set from counsel's answer. |
| CA-11 PITR drill passed | In progress (#188): WAL archiving and weekly base backups (part 1), the point-in-time restore command and its drill on the agreed volume, passed on a cloud machine with an RTO of 32 s ([restore-drill.md](restore-drill.md), part 2), and archiving and base backups on the status page, with banners (part 3): all merged. The automatic off-site copy (part 4) is deferred to V2 by the owner: V1 runs on one PC, and the USB rotation is its off-site copy ([backup.md](backup.md#the-usb-rotation-v1s-off-site-copy)). Remaining: the PITR drill on the pharmacy's own PC |
| CA-03 configured per the regulatory answer | Waits on CA-05 |
| The accountant accepts the month-end pack (CA-13), or confirms the exports suffice | Not started |

## Final V1 evaluation (30 December 2026)

The V1 acceptance test ([acceptance-test.md](acceptance-test.md)) traced every *must* requirement to its evidence and
ran the whole suite again on the production images. Development found no failure in what was built. Two
requirements are partly met: NFR-2 (the 5-year dataset was not loaded) and NFR-8 (Firefox was not tested). The user
acceptance test (§4 there) is for the owner and the pilot pharmacist on the pharmacy's PC, with the
[user manual](user-manual.md).

This evaluation closes no criterion above by itself. The criteria marked open still decide the pilot.

## 4. What closes the gate, by who

| Who | What |
|---|---|
| Owner, paperwork | Sign the key custody record (#151). Answer checklist A1–A5. Approve the incident procedure and fill in its names. Approve the threat model. |
| Owner, on site | The plug-pull drill with the UPS (#158). Put the USB rotation in place. Confirm the first weekly verification. Install with new database passwords. Train the staff in both languages. |
| Pilot pharmacist | Sign off labels, registers, verification and the allergy workflow. Validate R2–R6 and R9–R12. |
| Tax adviser | Answer R7–R9 and the fiscal receipt question (CA-17), in writing. |
| Counsel | Answer the retention questions ([data-retention.md](data-retention.md)) and the PDPP items marked EVR. |
| Native Amharic speaker | Review the Amharic texts. |
| Development | Nothing open: finding 1 is fixed by #184. |

## Decision

| | |
|---|---|
| Pilot go / no-go | |
| Decided by, date | |
| Conditions | |
