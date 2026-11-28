import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base: './'` keeps every asset path relative, so the bundle works from any
// static host or sub-path (and from a local file:// open of dist/index.html).
export default defineConfig({
  base: './',
  plugins: [react()],
});
