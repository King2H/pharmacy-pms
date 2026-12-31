// Checks the built stylesheet against the oldest browsers a counter PC may run: Chrome and Edge 109 (the last on
// Windows 7 and 8.1), Firefox 115 ESR and Safari 16.4 (ADR-0018, docs/web-styling.md). Vite already lowers what it
// can for those (build.target); this fails on what can't be lowered, unless a fallback comes first.
// `npm run check:css` after `npm run build`. Plain Node: it runs the same on Windows and Linux.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** CSS those browsers don't understand, with the version that first does. */
export const TOO_NEW = [
  { pattern: /:has\(/, what: ':has()', since: 'Firefox 121' },
  { pattern: /@starting-style/, what: '@starting-style', since: 'Chrome 117, Firefox 129' },
  { pattern: /@scope/, what: '@scope', since: 'Chrome 118' },
  { pattern: /@position-try|anchor-name|position-anchor/, what: 'anchor positioning', since: 'Chrome 125' },
  { pattern: /field-sizing/, what: 'field-sizing', since: 'Chrome 123' },
  { pattern: /light-dark\(/, what: 'light-dark()', since: 'Chrome 123' },
  {
    pattern: /:(popover-open|open)(?![\w-])/,
    what: ':popover-open, :open',
    since: 'Chrome 114',
    unlessIn: /:is\(|:where\(/,
  },
];
/** Colour functions newer than those browsers: allowed only inside @supports, after a plain fallback. */
const NEW_COLOUR = /color-mix\(|okl(ch|ab)\(|(?<![\w-])l(ab|ch)\(|rgb\(from /;

/** Parses CSS into nested blocks: { prelude, body, children }. Enough for minified, well-formed output. */
function blocks(css) {
  const root = { prelude: '', body: '', children: [] };
  const stack = [root];
  let text = '';
  for (let i = 0; i < css.length; i++) {
    const char = css[i];
    if (char === '"' || char === "'") {
      const end = css.indexOf(char, i + 1);
      text += css.slice(i, end + 1);
      i = end;
    } else if (char === '/' && css[i + 1] === '*') i = css.indexOf('*/', i + 2) + 1;
    else if (char === '{') {
      const parts = text.split(';');
      stack.at(-1).body += parts.slice(0, -1).join(';');
      const block = { prelude: parts.at(-1).trim(), body: '', children: [] };
      stack.at(-1).children.push(block);
      stack.push(block);
      text = '';
    } else if (char === '}') {
      stack.pop().body += text;
      text = '';
    } else text += char;
  }
  return root;
}

export function problems(css) {
  const found = [];
  const legacy = [];
  (function walk(block, { inLegacy, inSupports, inStyleRule }) {
    for (const child of block.children) {
      const { prelude } = child;
      const atRule = prelude.startsWith('@');
      const here = {
        inLegacy: inLegacy || /^@layer\s+legacy\b/.test(prelude),
        inSupports: inSupports || prelude.startsWith('@supports'),
        inStyleRule: inStyleRule || !atRule,
      };
      const report = (what) => (here.inLegacy ? legacy : found).push(`${what}: ${prelude.slice(0, 80)}`);
      if (!atRule && inStyleRule) report('nested rule (native CSS nesting, Chrome 112)');
      for (const rule of TOO_NEW)
        if (rule.pattern.test(prelude) && !(rule.unlessIn && rule.unlessIn.test(prelude)))
          report(`${rule.what} (${rule.since})`);
      if (NEW_COLOUR.test(child.body) && !here.inSupports) report('colour function without a fallback (Chrome 111)');
      walk(child, here);
    }
  })(blocks(css), { inLegacy: false, inSupports: false, inStyleRule: false });
  return { found, legacy };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const assets = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web/dist/assets');
  const files = readdirSync(assets).filter((name) => name.endsWith('.css'));
  if (!files.length) throw new Error(`No stylesheet in ${assets}: run npm run build first.`);
  let failed = false;
  for (const name of files) {
    const { found, legacy } = problems(readFileSync(path.join(assets, name), 'utf8'));
    if (legacy.length)
      console.log(
        `${name}: the legacy layer uses ${legacy.length} rule(s) that Firefox 115 ignores (fixed at migration):\n  ${legacy.join('\n  ')}`,
      );
    if (found.length) {
      failed = true;
      console.error(`${name}: CSS too new for the oldest supported browsers:\n  ${found.join('\n  ')}`);
    } else console.log(`${name}: fits Chrome and Edge 109, Firefox 115 and Safari 16.4.`);
  }
  process.exitCode = failed ? 1 : 0;
}
