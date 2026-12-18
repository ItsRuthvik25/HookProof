import { defineConfig } from 'vite'
export default defineConfig({
  root: 'client',
  publicDir: '../public',
  build: { outDir: '../dist', emptyOutDir: true },
  esbuild: { jsx: 'automatic' },
})
