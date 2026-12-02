import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { buildFrameAncestorsCsp } from './src/bridge/originGuard';

const vercelEnv = process.env.VERCEL_ENV || process.env.VITE_VERCEL_ENV || '';
const frameAncestorsCsp = buildFrameAncestorsCsp({
  extraOriginsRaw: process.env.VITE_BRIDGE_EXTRA_ORIGINS,
  vercelEnv,
});

export default defineConfig({
  plugins: [react()],
  define: {
    __DA_VERCEL_ENV__: JSON.stringify(vercelEnv),
  },
  server: {
    headers: {
      'Content-Security-Policy': frameAncestorsCsp,
    },
  },
  preview: {
    headers: {
      'Content-Security-Policy': frameAncestorsCsp,
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ['recharts'],
          pdf: ['jspdf', 'jspdf-autotable'],
          excel: ['exceljs'],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['tests/**/*.test.ts'],
  },
});
