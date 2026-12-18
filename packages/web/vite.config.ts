import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@pigeonmd/core': path.resolve(import.meta.dirname, '../core/src/index.ts'),
      '@': path.resolve(import.meta.dirname, 'src'),
      // core's skillfs.ts co-locates the pure parse/serialize helpers with
      // node-only code — stub those builtins so the browser bundle builds
      // (the stubbed functions are dead code after tree-shaking)
      'node:crypto': path.resolve(import.meta.dirname, 'src/node-builtin-stub.ts'),
      'node:fs/promises': path.resolve(import.meta.dirname, 'src/node-builtin-stub.ts'),
      'node:path': path.resolve(import.meta.dirname, 'src/node-builtin-stub.ts'),
    },
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:4747',
    },
  },
  build: {
    outDir: 'dist',
  },
})
