/// <reference types="node" />
import { readFileSync } from 'node:fs';
import {
  BUILT_FROM_PIECES,
  classStrings,
  legacyClasses,
  legacyCss,
  sourceFiles,
  tailwindGenerates,
} from '../../../../tools/web/styleSources.mjs';
import { problems } from '../../../../tools/web/check-css-baseline.mjs';

/**
 * Who styles what, while the legacy stylesheet and Tailwind coexist (#195, docs/web-styling.md). The legacy layer
 * only shrinks; an element is styled by legacy classes or by utilities, never both; components/ui uses only
 * utilities that exist in our theme; and no class name is built from pieces, which Tailwind could not see.
 */

/**
 * The legacy stylesheet's size after the last migration: 1393 lines at T1, 1181 after the pilot (T3), 1160 after the
 * shared form pieces (T4.0). It may only shrink: lower this in each PR that deletes legacy rules.
 */
const LEGACY_LINES = 222;

let generates: Awaited<ReturnType<typeof tailwindGenerates>>;
const legacy = legacyClasses();
beforeAll(async () => {
  generates = await tailwindGenerates();
});

function mixed(file: string, text?: string) {
  return classStrings(file, text).attributes.flatMap((attribute) => {
    const old = attribute.classes.filter((name) => legacy.has(name));
    const utilities = [...generates(attribute.classes.filter((name) => !legacy.has(name)))];
    return old.length && utilities.length
      ? [`${file}:${attribute.line}: ${old.join(' ')} + ${utilities.join(' ')}`]
      : [];
  });
}

describe('style ownership', () => {
  it('lets the legacy stylesheet only shrink', () => {
    const lines = readFileSync(legacyCss, 'utf8').trimEnd().split('\n').length;
    expect(lines).toBeLessThanOrEqual(LEGACY_LINES);
  });

  it('never styles one element with legacy classes and utilities together', () => {
    expect(sourceFiles().flatMap((file) => mixed(file))).toEqual([]);
  });

  it('catches an element that mixes the two, through constants too', () => {
    const page = `
      const extra = 'mt-4';
      export const A = () => <div className="actions p-4" />;
      export const B = () => <div className={\`actions \${extra}\`} />;
      export const C = () => <div className="actions" />;`;
    expect(mixed('features/x/Page.tsx', page)).toEqual([
      'features/x/Page.tsx:3: actions + p-4',
      'features/x/Page.tsx:4: actions + mt-4',
    ]);
  });

  it('builds components/ui from utilities of our theme only, never from legacy classes', () => {
    const files = sourceFiles().filter((file) => file.startsWith('components/ui/'));
    expect(files.length).toBeGreaterThan(5);
    const classes = new Set(
      files.flatMap((file) => {
        const { attributes, constantClasses } = classStrings(file);
        return [...attributes.flatMap((attribute) => attribute.classes), ...constantClasses];
      }),
    );
    const known = generates(classes);
    expect([...classes].filter((name) => legacy.has(name))).toEqual([]);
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
  it('are written in full, except the legacy ones listed to go at their migration', () => {
    const built = sourceFiles().flatMap((file) =>
      classStrings(file).attributes.flatMap((attribute) => (attribute.pieces.length ? [file] : [])),
    );
    expect(built.filter((file) => !BUILT_FROM_PIECES.some((entry) => entry.file === file))).toEqual([]);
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
    expect(problems(css)).toEqual({ found: [], legacy: [] });
  });

  it('refuse what they would ignore: nesting, :has(), new colours with no fallback, popovers', () => {
    const css =
      '@layer utilities{.a{color:red;&:hover{color:blue}}.b:has(>p){color:red}' +
      '.c{background:color-mix(in oklab,red 50%,transparent)}.d:popover-open{display:flex}}';
    expect(problems(css).found).toEqual([
      'nested rule (native CSS nesting, Chrome 112): &:hover',
      ':has() (Firefox 121): .b:has(>p)',
      'colour function without a fallback (Chrome 111): .c',
      ':popover-open, :open (Chrome 114): .d:popover-open',
    ]);
  });

  it('report the legacy layer separately, as it is left to the migration', () => {
    expect(problems('@layer legacy{label:has(>input){display:flex}}')).toEqual({
      found: [],
      legacy: [':has() (Firefox 121): label:has(>input)'],
    });
  });
});
