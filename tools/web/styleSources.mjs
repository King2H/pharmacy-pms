// What the web app's source says about its styles (#195, docs/web-styling.md): the legacy class names, the class
// strings written in the source, and which of them Tailwind turns into utilities. Shared by the style test
// (apps/web/src/styles/styles.test.ts) and `npm run styles:unused`. Plain Node: it runs the same on Windows and Linux.
import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'tailwindcss';
import ts from 'typescript';

const require = createRequire(import.meta.url);
export const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web/src');
export const legacyCss = path.join(webSrc, 'styles', 'legacy.css');

/**
 * Class names built from pieces. Tailwind can't see those, so new code never does it; these are legacy classes,
 * removed when their pages migrate (each listed with the prefix it builds).
 */
export const BUILT_FROM_PIECES = [
  { file: 'features/sales/ReceiptPage.tsx', prefix: 'receipt-' },
  { file: 'features/receivables/CustomerPaymentReceiptPage.tsx', prefix: 'receipt-' },
  { file: 'features/sales/DispensingOrdersPage.tsx', prefix: 'badge' },
  { file: 'features/patients/AllergySummary.tsx', prefix: 'allergy-' },
];

/** Every class the legacy stylesheet defines. */
export function legacyClasses(css = readFileSync(legacyCss, 'utf8')) {
  const names = new Set();
  const withoutNoise = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/url\([^)]*\)/g, '')
    .replace(/'[^']*'|"[^"]*"/g, '');
  // Only selectors: the text before each `{`, so numbers such as 0.5rem in declarations are never read as classes.
  for (const [, selector] of withoutNoise.matchAll(/([^{};]+)\{/g)) {
    for (const [, name] of selector.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) names.add(name);
  }
  return names;
}

/** The web app's source files (tests excluded), as paths relative to apps/web/src with forward slashes. */
export function sourceFiles(dir = webSrc) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => path.relative(webSrc, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((file) => !file.startsWith('tests/'));
}

const tokens = (text) => text.split(/\s+/).filter(Boolean);

/**
 * The class strings of a file: for each `className`, the literal text it can take (following same-file
 * constants), and whether part of it is built from pieces (`bg-${tone}`, 'bg-' + tone). Also every string literal
 * in the file, for the unused-class report, and the strings of the file's top-level constants.
 */
export function classStrings(file, text = readFileSync(path.join(webSrc, file), 'utf8')) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const constants = new Map();
  for (const statement of source.statements) {
    const list = ts.isVariableStatement(statement) ? statement.declarationList : null;
    if (!list || !(list.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of list.declarations)
      if (ts.isIdentifier(declaration.name) && declaration.initializer)
        constants.set(declaration.name.text, declaration.initializer);
  }
  const line = (node) => source.getLineAndCharacterOfPosition(node.getStart()).line + 1;

  function collect(node, out, seen = new Set()) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.strings.push(node.text);
    else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
      out.strings.push(...parts);
      parts.forEach((part, i) => {
        const touchesNext = i < parts.length - 1 && /\S$/.test(part);
        const touchesPrevious = i > 0 && /^\S/.test(part);
        if (touchesNext || touchesPrevious) out.pieces.push(line(node));
      });
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      for (const [side, other] of [
        [node.left, node.right],
        [node.right, node.left],
      ])
        if (ts.isStringLiteral(side) && !ts.isStringLiteral(other)) {
          const touching = side === node.left ? /\S$/.test(side.text) : /^\S/.test(side.text);
          if (touching) out.pieces.push(line(node));
        }
    } else if (ts.isIdentifier(node) && constants.has(node.text) && !seen.has(node.text)) {
      seen.add(node.text);
      collect(constants.get(node.text), out, seen);
      return;
    }
    // Only values: keys of an object of variants and property names are not classes.
    if (ts.isPropertyAssignment(node)) return collect(node.initializer, out, seen);
    if (ts.isPropertyAccessExpression(node)) return collect(node.expression, out, seen);
    if (ts.isCallExpression(node)) {
      // .join(' ') of an array of class strings, or a translation: only the array side counts.
      collect(node.expression, out, seen);
      return;
    }
    ts.forEachChild(node, (child) => collect(child, out, seen));
  }

  const attributes = [];
  const literals = [];
  (function walk(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'className' && node.initializer) {
      const out = { line: line(node), strings: [], pieces: [] };
      collect(node.initializer, out);
      attributes.push({ line: out.line, classes: out.strings.flatMap(tokens), pieces: out.pieces });
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literals.push(node.text);
    if (ts.isTemplateExpression(node))
      literals.push(node.head.text, ...node.templateSpans.map((span) => span.literal.text));
    ts.forEachChild(node, walk);
  })(source);
  const constantClasses = [...constants.values()].flatMap((value) => {
    const out = { strings: [], pieces: [] };
    collect(value, out);
    return out.strings.flatMap(tokens);
  });
  return { attributes, literals, constantClasses };
}

/** A function telling, for class names, which ones Tailwind generates with our theme (styles/theme.css). */
export async function tailwindGenerates() {
  const compiler = await compile(
    "@import 'tailwindcss/theme.css' layer(theme);\n@import './styles/theme.css';\n@import 'tailwindcss/utilities.css' layer(utilities);",
    {
      base: webSrc,
      async loadStylesheet(id, base) {
        const file = id.startsWith('.') ? path.resolve(base, id) : require.resolve(id);
        return { path: file, base: path.dirname(file), content: await readFile(file, 'utf8') };
      },
    },
  );
  return (candidates) => {
    const css = compiler.build([...candidates]);
    const escape = (name) => name.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
    const asPattern = (text) => text.replace(/[\\[\]().*+?^$|{}]/g, '\\$&');
    return new Set(
      [...candidates].filter((name) => new RegExp(`\\.${asPattern(escape(name))}(?![\\w\\\\-])`).test(css)),
    );
  };
}
