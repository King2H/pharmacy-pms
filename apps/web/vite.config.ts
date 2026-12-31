import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The oldest browsers a counter PC may run (ADR-0018, docs/web-styling.md): Chrome and Edge 109 are the last on
  // Windows 7 and 8.1, Firefox 115 ESR the last there and on older macOS. Newer syntax is lowered to fit them.
  build: { target: ['chrome109', 'edge109', 'firefox115', 'safari16.4'] },
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: true } },
  },
});
