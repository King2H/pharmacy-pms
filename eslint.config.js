import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import moduleBoundaries from './tools/eslint/module-boundaries.js';

export default tseslint.config(
  { ignores: ['**/dist/', '**/coverage/', '**/node_modules/', '**/*.generated.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['apps/api/**/*.{ts,mjs,cjs}', 'packages/shared/**/*.ts', 'e2e/**/*.ts', 'tools/**/*.{js,mjs}', '*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // SQL lives only in repositories and the database layer (ADR-0001, ADR-0002). Types may be imported anywhere.
    files: ['apps/api/src/**/*.ts'],
    ignores: [
      'apps/api/src/**/*.repository.ts',
      'apps/api/src/db/**',
      'apps/api/src/tests/**',
      'apps/api/src/**/*.test.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'kysely', allowTypeImports: true, message: 'Run SQL only in a *.repository.ts file.' },
            { name: 'pg', allowTypeImports: true, message: 'Run SQL only in a *.repository.ts file.' },
          ],
        },
      ],
    },
  },
  {
    // Modules depend on each other only through their public interface (ADR-0015). Tests may reach inside.
    files: ['apps/api/**/*.ts', 'apps/web/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts', '**/*.test.tsx', 'apps/api/src/tests/**', 'apps/web/src/tests/**'],
    plugins: { boundaries: moduleBoundaries },
    rules: { 'boundaries/public-interface': 'error' },
  },
  prettier,
);
