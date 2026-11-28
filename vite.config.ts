import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base: './'` keeps every asset path relative, so the bundle works from any
// static host or sub-path (and from a local file:// open of dist/index.html).
export default defineConfig({
  base: './',
  plugins: [react()],
  // The solver runs in a module Web Worker (src/solver/client.ts).
  worker: { format: 'es' },
  // The modulepreload polyfill calls fetch() at runtime; every supported
  // browser has native modulepreload, and scripts/check-dist.ts forbids fetch.
  build: { modulePreload: { polyfill: false } },
});
