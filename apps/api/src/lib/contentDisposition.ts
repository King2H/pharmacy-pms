/** `inline; filename="…"; filename*=UTF-8''…`: the name as typed, with a plain fallback for old browsers. */
export function inlineDisposition(fileName: string): string {
  const plain = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `inline; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
