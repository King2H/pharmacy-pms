import path from 'node:path';

/**
 * Modules talk to each other only through their public interface, `<module>/index.ts` (ADR-0015).
 * A file may import anything inside its own module; from another module it may import only `index.js`.
 * Code outside the modules (the app shell, middleware, scripts) follows the same rule.
 */
const MODULE_ROOTS = /(apps\/api\/src\/modules|apps\/web\/src\/features)\/([^/]+)\/(.+)$/;

function moduleOf(file) {
  const match = MODULE_ROOTS.exec(file.split(path.sep).join('/'));
  return match ? { root: match[1], name: match[2], rest: match[3] } : null;
}

const publicInterface = {
  meta: {
    type: 'problem',
    docs: { description: 'Import another module only through its public interface (index.ts).' },
    messages: {
      deep: "Import '{{module}}' through its public interface ('{{module}}/index.js'), not '{{rest}}' (ADR-0015).",
    },
    schema: [],
  },
  create(context) {
    const importer = moduleOf(context.filename);
    function check(node) {
      const source = node.source?.value;
      if (typeof source !== 'string' || !source.startsWith('.')) return;
      const target = moduleOf(path.resolve(path.dirname(context.filename), source));
      if (!target || target.rest === 'index.js') return;
      if (importer && importer.root === target.root && importer.name === target.name) return;
      context.report({ node: node.source, messageId: 'deep', data: { module: target.name, rest: target.rest } });
    }
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    };
  },
};

export default { rules: { 'public-interface': publicInterface } };
