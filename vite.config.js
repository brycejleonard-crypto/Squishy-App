import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // relative base so the build works on GitHub Pages (/Squishy-App/) and locally
  base: './',
  plugins: [react()],
  server: { host: true },
});
