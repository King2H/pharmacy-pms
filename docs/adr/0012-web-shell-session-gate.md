# ADR-0012: Web shell: one API client, a server-driven session gate, one navigation rule

- **Status:** Proposed
- **Date:** 2026-12-09
- **Decision owner:** King2H
- **Related:** #21, ADR-0008 (localization), ADR-0009 (sessions), ADR-0010 (permissions)

## Context

The web app runs on shared counter terminals at 1366×768, mostly by keyboard, in Amharic or English. Sessions,
the idle lock, the forced password change and permissions are decided by the API (ADR-0009, ADR-0010). The web
app must never disagree with the server about them, and must not grow a second copy of those rules.

## Decision

1. **One API client.** Every request goes through `apps/web/src/lib/api.ts`: to `/api/v1`, with the session
   cookie and the session's CSRF token on unsafe methods. A failure becomes an `ApiError` carrying the registered
   error code; texts for the user come from the translation files, never from the server's English message.
2. **Server state in TanStack Query.** Each feature has `api.ts` (endpoint functions) and `queries.ts` (keys and
   hooks). No global store. One query client reacts to session answers from any request: `UNAUTHENTICATED` or
   `SESSION_EXPIRED` signs the screen out; `SESSION_LOCKED` or `PASSWORD_CHANGE_REQUIRED` reads the session again.
3. **A session gate decides the screen.** Every route but `/login` goes through `SessionGate`: no session → sign
   in (and back to the page asked for, inside the app only); a password set by someone else → change it; locked
   → the lock screen (PIN, same or another user); otherwise the app. The idle lock is the server's: the client
   reads `GET /auth/session` every 30 seconds (not counted as activity) and never runs its own timer. The gate
   hands its session to the screens behind it through a React context, so a screen never sees a session the gate
   has not checked.
4. **One navigation rule.** `PAGES` in `app/navigation.ts` gives each page its permission; the sidebar and the
   route guards both use it. The API checks the same permissions again; the rule only keeps people away from
   pages they could not use.
5. **Language and calendar per user.** i18next with both languages bundled (Amharic first) and Noto Sans
   Ethiopic bundled, so the app works without the internet. Before sign-in the language is remembered on the
   computer; after it, the user's own (`PUT /auth/preferences`) wins. Dates are shown and entered through
   `DateText` and `DateField` in the user's calendar; the API only sees Gregorian ISO dates.
6. **Tests** render the whole app in memory against a faked `fetch` and query the page by role and label.

## Consequences

**Positive**
- The server stays the only authority for sessions and permissions; the web app cannot drift from it.
- A new page is one route, one `PAGES` entry and its feature folder.

**Negative / costs**
- A lock shows up to 30 seconds late on a terminal nobody touches; any request made in that time shows it at once.
- Every text needs an Amharic translation reviewed by a native speaker before release.

## Alternatives considered

- **A client-side idle timer:** a second clock that can disagree with the server's; the server would still refuse.
- **Redux or another global store for server data:** duplicates what the query cache already does.
- **Permissions hard-coded per component:** sidebar and guards drift apart; one rule avoids that.
