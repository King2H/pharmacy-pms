import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

// npm packages stay external (installed next to the bundle in production); the workspace's own
// TypeScript packages are bundled, because Node cannot run their .ts sources.
const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const external = Object.keys(dependencies).filter((name) => !name.startsWith('@pms/'));

await build({
  entryPoints: ['src/server.ts'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  external,
  outfile: 'dist/server.mjs',
});
