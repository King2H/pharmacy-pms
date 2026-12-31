import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The screenshot comparison (#195, docs/web-styling.md): what is recorded once from an installation and then
 * replayed, so that two web builds are compared on exactly the same data. Both folders are git-ignored: the
 * recording holds the installation's data.
 */
export const visualDir = dirname(fileURLToPath(import.meta.url));
export const recordingDir = join(visualDir, '.recording');
export const languages = ['en', 'am'] as const;
export type Language = (typeof languages)[number];

/** Desktop counter screen, tablet, and 200% zoom on the counter screen (683×384 CSS pixels). */
export const sizes = {
  desktop: { width: 1366, height: 768 },
  tablet: { width: 1024, height: 768 },
  zoom200: { width: 683, height: 384 },
} as const;

/** One moment for every run, so "today", periods and relative dates are the same in each. */
export const fixedTime = new Date('2026-12-31T09:00:00+03:00');

/** Where the comparison serves the build (visual.config.ts). */
export const previewOrigin = 'http://localhost:4173';

/** The recording is made on the installation's address; the comparison replays it on the preview's. */
export function moveToPreview(har: string) {
  const data = JSON.parse(readFileSync(har, 'utf8')) as { log: { entries: { request: { url: string } }[] } };
  for (const entry of data.log.entries) {
    const url = new URL(entry.request.url);
    entry.request.url = `${previewOrigin}${url.pathname}${url.search}`;
  }
  writeFileSync(har, JSON.stringify(data));
}

export const harFile = (language: Language, signedIn: boolean) =>
  join(recordingDir, `${signedIn ? 'signed-in' : 'signed-out'}-${language}.har`);

export interface Recording {
  /** Pages of the signed-in app: the menu, then one of each detail page linked from it. */
  pages: string[];
  /** Pages before sign-in. */
  signedOut: string[];
}

export function readRecording(): Recording {
  try {
    return JSON.parse(readFileSync(join(recordingDir, 'pages.json'), 'utf8')) as Recording;
  } catch {
    throw new Error('No recording yet: run `npm run visual:record` first (docs/web-styling.md).');
  }
}

/** A file name for a page: /sales/1f…/receipt → sales-id-receipt. */
export const shotName = (path: string) =>
  path
    .replace(/^\//, '')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id')
    .replace(/[/?=&]+/g, '-') || 'home';
