import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

// npm packages stay external (installed next to the bundle in production); the workspace's own
// TypeScript packages are bundled, because Node cannot run their .ts sources. The command-line tools are
// bundled too, so the production image runs them without tsx (`node dist/setup.mjs <file>`).
const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const external = Object.keys(dependencies).filter((name) => !name.startsWith('@pms/'));

await build({
  entryPoints: {
    server: 'src/server.ts',
    setup: 'scripts/setup.ts',
    'create-admin': 'scripts/create-admin.ts',
    'break-glass': 'scripts/break-glass.ts',
    'app-role': 'scripts/app-role.ts',
    'migrate-guard': 'scripts/migrate-guard.ts',
    'audit-verify': 'scripts/audit-verify.ts',
    'ledger-check': 'scripts/ledger-check.ts',
    backup: 'scripts/backup.ts',
  },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  external,
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
});
