# ADR-0008: Localization: Amharic default, two calendars, ETB

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision owner:** King2H
- **Related:** Phase 1 §3.2 R14, §7.7, D12

## Context

Staff and patients use Amharic and the Ethiopian calendar. Medicine packs print Gregorian dates and drug
names in Latin script.

## Decision

1. UI in Amharic (default) and English, chosen per user, through translation files (i18next). A Ge'ez font
   is bundled so it works without the internet. Drug names stay as registered.
2. The database stores Gregorian dates and UTC timestamps only. Conversion to the Ethiopian calendar happens
   in a pure, tested `EthiopianDate` module in `packages/shared`, used by the UI and reports.
3. Date entry and display in either calendar, per user. Expiry dates are entered in Gregorian (as printed),
   with the Ethiopian date shown beside them. Reports support the Ethiopian fiscal year.
4. Business dates use `Africa/Addis_Ababa`. Money is ETB, `numeric` in the database, decimal strings in the
   API, and the shared `Money` type in code (no floating point).

## Consequences

**Positive**
- One source of truth for dates; calendar bugs are isolated in one tested module.

**Negative / costs**
- Every date input needs a dual-calendar picker.

## Alternatives considered

- **Store Ethiopian dates:** breaks date arithmetic, sorting and interoperability.
