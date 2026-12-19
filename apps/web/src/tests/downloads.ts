import { vi } from 'vitest';

/** Files a page saves (export to Excel or CSV): their names and contents, in order. */
export function captureDownloads(): { names: string[]; text: (index: number) => Promise<string> } {
  const blobs: Blob[] = [];
  const names: string[] = [];
  URL.createObjectURL = (blob: Blob) => {
    blobs.push(blob);
    return `blob:${blobs.length}`;
  };
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  return { names, text: async (index) => (blobs[index] as Blob).text() };
}
