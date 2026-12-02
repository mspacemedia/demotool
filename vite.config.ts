import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // BASE=/demotool/ when building for GitHub Pages (served from a sub-path)
  base: (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.BASE ?? '/',
  plugins: [react()],
  test: {
    environment: 'node',
  },
} as any);
