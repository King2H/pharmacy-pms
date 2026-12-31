// Lists the classes of the legacy stylesheet that no source file uses any more (#195): delete their rules in the
// PR that removed their last use, and paste this list into its description. `npm run styles:unused`
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BUILT_FROM_PIECES, classStrings, legacyClasses, sourceFiles, webSrc } from './styleSources.mjs';

const legacy = legacyClasses();
// Generous on purpose: a class counts as used if any string in the source holds it as a word, including
// querySelector('.x') and classList calls, so the list never names a class that is still in use.
const words = new Set();
for (const file of sourceFiles())
  for (const literal of classStrings(file).literals)
    for (const word of literal.split(/[\s.,#>:+~()[\]=]+/)) words.add(word);
for (const word of readFileSync(path.join(webSrc, '..', 'index.html'), 'utf8').split(/[^\w-]+/)) words.add(word);
const prefixes = BUILT_FROM_PIECES.map((entry) => entry.prefix);

const unused = [...legacy]
  .filter((name) => !words.has(name) && !prefixes.some((prefix) => name.startsWith(prefix)))
  .sort();
console.log(
  unused.length
    ? `Legacy classes no longer used (${unused.length} of ${legacy.size}):\n${unused.map((name) => `  .${name}`).join('\n')}`
    : `Every one of the ${legacy.size} legacy classes is still used.`,
);
