/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { classStrings, sourceFiles, tailwindGenerates, webSrc } from '../../../../tools/web/styleSources.mjs';
import { problems } from '../../../../tools/web/check-css-baseline.mjs';

/**
 * Who styles what (#195, docs/web-styling.md): every element is styled by its utilities; components/ui uses only
 * utilities that exist in our theme; no class name is built from pieces, which Tailwind could not see; and the base
 * layer (styles/base.css) styles elements and the page, never a class, so no stylesheet of classes grows back.
 */

let generates: Awaited<ReturnType<typeof tailwindGenerates>>;
beforeAll(async () => {
  generates = await tailwindGenerates();
});

/** The selectors of a stylesheet that name a class. */
function classSelectors(css: string) {
  const selectors = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/'[^']*'|"[^"]*"/g, '')
    .matchAll(/([^{};]+)\{/g);
  return [...selectors].map(([, selector]) => selector.trim()).filter((selector) => /\.-?[_a-zA-Z]/.test(selector));
}

describe('style ownership', () => {
  it('keeps classes out of the base layer: it styles elements and the page only', () => {
    expect(classSelectors(readFileSync(`${webSrc}/styles/base.css`, 'utf8'))).toEqual([]);
  });

  it('catches a class in a stylesheet, but not a number or a string', () => {
    const css = "/* .old */ td { padding: 0.45rem; font-family: 'a.b'; } .actions { display: flex; } p > .x { }";
    expect(classSelectors(css)).toEqual(['.actions', 'p > .x']);
  });

  it('builds components/ui from utilities of our theme only', () => {
    const files = sourceFiles().filter((file) => file.startsWith('components/ui/'));
    expect(files.length).toBeGreaterThan(5);
    const classes = new Set(
      files.flatMap((file) => {
        const { attributes, constantClasses } = classStrings(file);
        return [...attributes.flatMap((attribute) => attribute.classes), ...constantClasses];
      }),
    );
    const known = generates(classes);
    // A class that generates nothing is a typo, or one our theme removed (bg-red-500, shadow-md, text-xs).
    expect([...classes].filter((name) => !known.has(name))).toEqual([]);
  });

  it('knows the classes our theme removed', () => {
    expect([...generates(['bg-primary', 'bg-red-500', 'text-small', 'text-xs', 'rounded-lg', 'rounded-3xl'])]).toEqual([
      'bg-primary',
      'text-small',
      'rounded-lg',
    ]);
  });
});

describe('class names', () => {
  it('are written in full', () => {
    const built = sourceFiles().flatMap((file) =>
      classStrings(file).attributes.flatMap((attribute) =>
        attribute.pieces.length ? [`${file}:${attribute.line}`] : [],
      ),
    );
    expect(built).toEqual([]);
  });

  it('catches a class built from pieces, in a template or by +', () => {
    const page = `
      export const A = ({ tone }) => <span className={\`bg-\${tone}\`} />;
      export const B = ({ tone }) => <span className={'text-' + tone} />;
      export const C = ({ on }) => <span className={\`p-2 \${on ? 'bg-primary' : 'bg-surface'}\`} />;`;
    expect(classStrings('x.tsx', page).attributes.map((attribute) => attribute.pieces.length > 0)).toEqual([
      true,
      true,
      false,
    ]);
  });
});

describe('the oldest supported browsers (Chrome and Edge 109, Firefox 115, Safari 16.4)', () => {
  it('accept what Tailwind generates: flat rules, and new colours only after a plain fallback', () => {
    const css =
      '@layer utilities{.a:hover{color:red}.b{background-color:#0b6e4f80}' +
      '@supports (color:color-mix(in lab,red,red)){.b{background-color:color-mix(in oklab,red 50%,transparent)}}' +
      '.c:is([open],:popover-open,:open){display:flex}@media (width>=40rem){.d{display:grid}}}';
    expect(problems(css)).toEqual([]);
  });

  it('refuse what they would ignore: nesting, :has(), new colours with no fallback, popovers', () => {
    const css =
      '@layer utilities{.a{color:red;&:hover{color:blue}}.b:has(>p){color:red}' +
      '.c{background:color-mix(in oklab,red 50%,transparent)}.d:popover-open{display:flex}}';
    expect(problems(css)).toEqual([
      'nested rule (native CSS nesting, Chrome 112): &:hover',
      ':has() (Firefox 121): .b:has(>p)',
      'colour function without a fallback (Chrome 111): .c',
      ':popover-open, :open (Chrome 114): .d:popover-open',
    ]);
  });
});
