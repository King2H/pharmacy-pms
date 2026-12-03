import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Component tests only: no dev server, no backend. Separate from vite.config.ts so test-only
// dependencies never reach the production build.
export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
  },
});
