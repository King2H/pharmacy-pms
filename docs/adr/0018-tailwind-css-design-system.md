# ADR-0018: Tailwind CSS for the web app's design system

- **Status:** Accepted
- **Date:** 2026-12-31
- **Decision owner:** King2H
- **Related:** #195; ADR-0008 (Amharic, two calendars), ADR-0012 (web shell); `docs/accessibility.md`

## Context

The web app has one hand-written stylesheet of about 1,400 lines, with nine colour variables and no type, spacing
or component scale. It grew screen by screen, so filters, tables, headers and notices look different on different
pages (the UI audit of #195). More modules will come; without a shared system each one adds its own styles.

The owner considered plain CSS with tokens, then chose a utility framework for long-term consistency and for
developers who join later.

## Decision

1. **Tailwind CSS 4**, through its official Vite plugin, at build time only. It generates a static stylesheet with
   only the utilities found in the source, so the CSP (`style-src 'self'`) is unchanged and no styling code runs in
   the browser. It needs Chrome or Edge 111+ or Firefox 128+, which fits NFR-8 (current browsers).
2. **Tokens in one place.** `apps/web/src/styles/theme.css` defines every colour, font, text size, radius, shadow
   and breakpoint under `@theme`. Tailwind's own palette and scales are removed, so only the design system's values
   can be used.
3. **Cascade layers in a fixed order:** `theme, base, legacy, components, utilities`. The existing stylesheet moves
   unchanged into the `legacy` layer (`styles/legacy.css`), where its rules keep their order and specificity.
   Utilities come after it, so a migrated element cannot be overridden by an old selector.
4. **No Preflight while legacy CSS exists.** Tailwind's reset removes heading sizes, list bullets and margins that
   the legacy pages rely on. It is reconsidered when the legacy layer is empty.
5. **Components, not class soup.** Shared React components in `src/components/ui` own their styling. Variants are
   typed props, and there is one component per purpose.
6. **No runtime styling helpers and no component library.** shadcn/ui's approach is followed without its generator
   or helpers (`clsx`, `tailwind-merge`, `class-variance-authority`). Radix modals are not used: their scroll lock
   injects a `<style>` element, which the CSP blocks. Dialogs use the native `<dialog>`.
7. **Incremental migration.** Each element is styled either by legacy classes or by utilities, never both. The
   legacy layer only shrinks: a selector is deleted in the change that removes its last use. Shared components and
   the Profitability page come first, for the owner's visual approval, then one module at a time, the counter last.

## Consequences

- Every screen can be brought to one look without rewriting the app, and new modules start from the same parts.
- During the migration two styling systems coexist. The layer order and the one-owner rule keep them from
  conflicting; the cost is a larger stylesheet until legacy rules are deleted.
- Class names must be written in full in the source (no `'bg-' + tone`), or Tailwind does not generate them.
- Counter PCs need a current Chrome or Edge (Windows 10 or 11). A PC stuck on Chrome 109 (Windows 7 or 8.1) would
  not render the new screens correctly.
- Tailwind's compiler is a native module installed per platform (Linux in CI and the image, Windows for
  development); its version is pinned in the lockfile and watched by Dependabot.
